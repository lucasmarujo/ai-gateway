using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AiGateway;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Configuration;
using StackExchange.Redis;
using Xunit;

public sealed class GatewayTests : IAsyncLifetime
{
    private const string Token = "test-token-for-private-service-authentication";
    private readonly string _redis = Environment.GetEnvironmentVariable("GATEWAY_TEST_REDIS") ?? "localhost:6379";
    private readonly string _namespace = "ai-gateway-test-" + Guid.NewGuid().ToString("N");
    private IConnectionMultiplexer _connection = null!;

    public async Task InitializeAsync()
    {
        _connection = await ConnectionMultiplexer.ConnectAsync(_redis);
    }

    public async Task DisposeAsync() => await _connection.DisposeAsync();

    [Fact]
    public async Task RunsRequireServiceAuthenticationAndValidMessages()
    {
        using var app = NewApp(new Stub());
        using var client = app.CreateClient();

        using var denied = await client.PostAsJsonAsync("/internal/runs", Request());
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);

        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);
        using var invalid = await client.PostAsJsonAsync("/internal/runs", Request() with
        {
            Messages = [new("system", "override")]
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    [Fact]
    public async Task StreamEmitsToolAndResponseInOrderWithoutPrivatePayloads()
    {
        var handler = new Stub(ToolStream, AnswerStream);
        using var app = NewApp(handler);
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);

        using var response = await client.PostAsJsonAsync("/internal/runs", Request());
        var events = await ReadEvents(response);
        var types = events.Select(item => item.GetProperty("type").GetString()).ToArray();

        Assert.Equal(new[] { "run_started", "step", "step", "step", "step", "step", "step", "step", "step", "delta", "step", "step", "run_finished" }, types);
        Assert.Equal(Enumerable.Range(1, events.Length), events.Select(item => item.GetProperty("sequence").GetInt32()));
        Assert.Equal(2, handler.Requests.Count);
        Assert.Contains("tool-1", handler.Requests[1]);
        Assert.Contains("DEMO-2048", handler.Requests[1]);
        Assert.DoesNotContain(events, item => item.GetRawText().Contains("PRIVATE_REASONING"));
        Assert.DoesNotContain(events, item => item.GetRawText().Contains("order_id"));
        var steps = events.Where(item => item.GetProperty("type").GetString() == "step").Select(item => item.GetProperty("payload")).ToArray();
        var toolSteps = steps.Where(item => item.GetProperty("id").GetString() == "tool").ToArray();
        Assert.Equal("DEMO-2048", toolSteps[0].GetProperty("input").GetProperty("order").GetString());
        Assert.Equal("Em rota de entrega", toolSteps[1].GetProperty("output").GetProperty("status").GetString());
        Assert.Equal("Em rota de entrega", steps.Single(item => item.GetProperty("id").GetString() == "generation" &&
            item.GetProperty("state").GetString() == "active").GetProperty("input").GetProperty("toolResult").GetString());
        Assert.Null(OrderCatalog.InspectableId("untrusted-value"));
        Assert.Equal(28, events[^1].GetProperty("payload").GetProperty("inputTokens").GetInt32());
    }

    [Fact]
    public async Task RetryIsBoundedAndPartialResponseIsNeverRetried()
    {
        var handler = new Stub(null, AnswerStream, InterruptedStream);
        using var app = NewApp(handler);
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);

        using var recovered = await client.PostAsJsonAsync("/internal/runs", Request("fast"));
        var recoveredEvents = await ReadEvents(recovered);
        Assert.Contains(recoveredEvents, item => item.GetRawText().Contains("\"id\":\"retry\""));
        Assert.Equal("run_finished", recoveredEvents[^1].GetProperty("type").GetString());

        using var interrupted = await client.PostAsJsonAsync("/internal/runs", Request("fast"));
        var interruptedEvents = await ReadEvents(interrupted);
        Assert.Contains(interruptedEvents, item => item.GetProperty("type").GetString() == "delta");
        Assert.Equal("run_error", interruptedEvents[^1].GetProperty("type").GetString());
        Assert.Equal(3, handler.Requests.Count);
    }

    [Fact]
    public async Task ParallelAdmissionAcrossInstancesEnforcesBudgetAndSessionIsolation()
    {
        var settings = new GatewaySettings("unused", "unused", _redis, 5 * GatewaySettings.ReserveMicroUsd, 20, _namespace);
        await using var secondConnection = await ConnectionMultiplexer.ConnectAsync(_redis);
        var instances = new[] { new RedisAdmission(_connection, settings), new RedisAdmission(secondConnection, settings) };
        var runs = await Task.WhenAll(Enumerable.Range(0, 50).Select(async index =>
        {
            var id = Guid.NewGuid().ToString("N");
            var status = await instances[index % 2].ReserveAsync(Request() with { Session = index.ToString("x64") }, id);
            return (id, status);
        }));

        Assert.Equal(5, runs.Count(item => item.status is null));
        Assert.Equal(45, runs.Count(item => item.status == "budget_limit"));

        var first = runs.First(item => item.status is null);
        await instances[0].SettleAsync(first.id, 4);
        await instances[1].SettleAsync(first.id, 0);
        var reservation = Guid.NewGuid().ToString("N");
        Assert.Equal("budget_limit", await instances[0].ReserveAsync(Request(), reservation));
    }

    [Fact]
    public async Task SessionLeaseIsSharedAcrossInstancesAndReleasedOnSettlement()
    {
        var settings = new GatewaySettings("unused", "unused", _redis, 10 * GatewaySettings.ReserveMicroUsd, 20, _namespace);
        await using var secondConnection = await ConnectionMultiplexer.ConnectAsync(_redis);
        var first = new RedisAdmission(_connection, settings);
        var second = new RedisAdmission(secondConnection, settings);
        var request = Request();

        Assert.Null(await first.ReserveAsync(request, "first"));
        Assert.Equal("concurrency_limit", await second.ReserveAsync(request, "second"));
        Assert.Null(await second.ReserveAsync(request with { Session = new string('a', 64) }, "third"));
        await first.SettleAsync("first", null);
        Assert.Null(await second.ReserveAsync(request, "second"));
    }

    [Fact]
    public async Task TwentyConcurrentStreamsRemainIsolated()
    {
        const int count = 20;
        using var app = NewApp(new LoadStub(count), concurrentRuns: count);
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);

        var streams = await Task.WhenAll(Enumerable.Range(0, count).Select(async index =>
        {
            using var response = await client.PostAsJsonAsync("/internal/runs",
                Request("fast") with { Session = index.ToString("x64") });
            return await ReadEvents(response);
        }));

        Assert.All(streams, events => Assert.Equal("run_finished", events[^1].GetProperty("type").GetString()));
        Assert.Equal(count, streams.Select(events => events[0].GetProperty("runId").GetString()).Distinct().Count());
    }

    [Fact]
    public async Task McpProfileDiscoversAndCallsPrivateServer()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Configuration["MCP_INTERNAL_TOKEN"] = Token;
        await using var catalog = McpCatalogHost.Create(builder);
        await catalog.StartAsync();
        var address = new Uri(new Uri(catalog.Urls.Single()), "/mcp");
        using var requester = new HttpClient();
        using var unauthenticated = await requester.GetAsync(address);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);

        var provider = new Stub(ToolStream, AnswerStream);
        using var app = NewApp(provider, settings: new Dictionary<string, string?>
        {
            ["MCP_INTERNAL_URL"] = address.ToString(),
            ["MCP_INTERNAL_TOKEN"] = Token
        });
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);
        using var run = await client.PostAsJsonAsync("/internal/runs", Request("mcp"));
        var events = await ReadEvents(run);

        Assert.Equal("run_finished", events[^1].GetProperty("type").GetString());
        Assert.Contains(events, item => item.GetRawText().Contains("\"id\":\"mcp_discovery\""));
        Assert.Contains(events, item => item.GetRawText().Contains("\"id\":\"mcp_call\""));
        Assert.Contains("DEMO-2048", provider.Requests[1]);
        Assert.Contains("Confirma", provider.Requests[1]);
    }

    [Fact]
    public async Task RagUsesRedisVectorSearchAndSkipsGroqForOutOfCorpusQueries()
    {
        var provider = new Stub(AnswerStream);
        var embeddings = new EmbeddingStub();
        using var app = NewApp(provider, settings: new Dictionary<string, string?>
        {
            ["EMBEDDINGS_INTERNAL_URL"] = "http://example.test",
            ["EMBEDDINGS_INTERNAL_TOKEN"] = Token
        }, privateHandler: embeddings);
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", Token);
        using var withContext = await client.PostAsJsonAsync("/internal/runs", Request("rag") with
        {
            Style = "precise",
            Messages = [new("user", "Meu produto chegou danificado.")]
        });
        var events = await ReadEvents(withContext);
        var sources = events.Single(item => item.GetProperty("type").GetString() == "sources")
            .GetProperty("payload").GetProperty("items");
        Assert.Equal("S1", sources[0].GetProperty("id").GetString());
        Assert.Equal(1, sources.GetArrayLength());
        Assert.Contains(events, item => item.GetProperty("type").GetString() == "step" &&
            item.GetProperty("payload").GetProperty("id").GetString() == "inference" &&
            item.GetProperty("payload").TryGetProperty("input", out var input) && input.GetProperty("sources").GetString() == "S1");
        Assert.Contains("[S1] Objeto avariado", provider.Requests[0]);
        Assert.Contains("\"temperature\":0.2", provider.Requests[0]);
        Assert.Equal("run_finished", events[^1].GetProperty("type").GetString());

        using var outsideCorpus = await client.PostAsJsonAsync("/internal/runs", Request("rag") with
        {
            Messages = [new("user", "Química fora do corpus")]
        });
        var fallback = await ReadEvents(outsideCorpus);
        Assert.Equal(0, fallback[^1].GetProperty("payload").GetProperty("attempts").GetInt32());
        Assert.Single(provider.Requests);
        Assert.Equal(1, embeddings.PassageRequests);
        Assert.Equal(2, embeddings.QueryRequests);
    }

    [Theory]
    [InlineData("run_shell", "{\"order_id\":\"DEMO-2048\"}")]
    [InlineData("lookup_demo_order", "{\"order_id\":\"DEMO-2048\",\"extra\":true}")]
    [InlineData("lookup_demo_order", "{\"order_id\":42}")]
    public void ToolRejectsUnknownNamesAndUnexpectedArguments(string name, string arguments) =>
        Assert.Throws<ProviderException>(() => OrderCatalog.ReadOrderId(new("id", name, arguments)));

    [Fact]
    public async Task ReaderHonorsCancellation()
    {
        using var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(40));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            GroqClient.ReadCompletionAsync(new WaitingStream(), false, _ => Task.CompletedTask, cancellation.Token));
    }

    [Fact]
    public async Task ReaderRejectsOversizedUnterminatedFrame()
    {
        using var oversized = new MemoryStream(Encoding.UTF8.GetBytes("data: " + new string('x', 280_000)));
        var error = await Assert.ThrowsAsync<ProviderException>(() =>
            GroqClient.ReadCompletionAsync(oversized, false, _ => Task.CompletedTask, CancellationToken.None));
        Assert.Equal("invalid_provider_stream", error.Code);
    }

    private WebApplicationFactory<Program> NewApp(HttpMessageHandler stub, int concurrentRuns = 8,
        Dictionary<string, string?>? settings = null, HttpMessageHandler? privateHandler = null)
    {
        Environment.SetEnvironmentVariable("GATEWAY_INTERNAL_TOKEN", Token);
        Environment.SetEnvironmentVariable("GROQ_API_KEY", "test-provider-key");
        Environment.SetEnvironmentVariable("REDIS_CONNECTION", _redis);
        Environment.SetEnvironmentVariable("GATEWAY_REDIS_NAMESPACE", _namespace);
        Environment.SetEnvironmentVariable("GATEWAY_CONCURRENT_RUNS", concurrentRuns.ToString());
        return new WebApplicationFactory<Program>().WithWebHostBuilder(host => host
            .ConfigureAppConfiguration(configuration => configuration.AddInMemoryCollection(settings ?? []))
            .ConfigureTestServices(services =>
        {
            services.RemoveAll<GroqClient>();
            services.AddSingleton(new GroqClient(new HttpClient(stub) { BaseAddress = new Uri("https://example.test/") }));
            if (privateHandler is not null)
                services.AddHttpClient("private-services").ConfigurePrimaryHttpMessageHandler(() => privateHandler);
        }));
    }

    private static RunRequest Request(string profile = "tools") => new(
        profile, new string('b', 64), new string('c', 64), [new("user", "Onde está o pedido DEMO-2048?")]);

    private static async Task<JsonElement[]> ReadEvents(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        var stream = await response.Content.ReadAsStringAsync();
        return stream.Split("\n\n", StringSplitOptions.RemoveEmptyEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line[6..])).ToArray();
    }

    private const string ToolStream = """
        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tool-1","function":{"name":"lookup_demo_order","arguments":"{\"order_"}}]}}]}
        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"id\":\"DEMO-2048\"}"}}]},"finish_reason":"tool_calls"}],"x_groq":{"usage":{"prompt_tokens":14,"completion_tokens":7}}}
        data: [DONE]
        """;

    private const string AnswerStream = """
        data: {"choices":[{"delta":{"reasoning":"PRIVATE_REASONING","content":"Em rota de entrega."},"finish_reason":"stop"}],"x_groq":{"usage":{"prompt_tokens":14,"completion_tokens":7}}}
        data: [DONE]
        """;

    private const string InterruptedStream = """
        data: {"choices":[{"delta":{"content":"Texto parcial"}}]}
        """;

    private sealed class Stub(params string?[] responses) : HttpMessageHandler
    {
        public List<string> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var projected = responses[Requests.Count];
            Requests.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            return projected is null
                ? new HttpResponseMessage(HttpStatusCode.TooManyRequests)
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(projected, Encoding.UTF8, "text/event-stream") };
        }
    }

    private sealed class WaitingStream : MemoryStream
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return 0;
        }
    }

    private sealed class LoadStub(int streams) : HttpMessageHandler
    {
        private int _requests;
        private readonly TaskCompletionSource _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (Interlocked.Increment(ref _requests) == streams)
                _ready.SetResult();

            await _ready.Task.WaitAsync(TimeSpan.FromSeconds(8), cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(AnswerStream, Encoding.UTF8, "text/event-stream")
            };
        }
    }

    private sealed class EmbeddingStub : HttpMessageHandler
    {
        public int PassageRequests { get; private set; }
        public int QueryRequests { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("Bearer " + Token, request.Headers.Authorization?.ToString());
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var root = payload.RootElement;
            var inputs = root.GetProperty("inputs");
            float[][] vectors;
            if (root.GetProperty("kind").GetString() == "passage")
            {
                PassageRequests++;
                vectors = Enumerable.Range(0, inputs.GetArrayLength()).Select(Vector).ToArray();
            }
            else
            {
                QueryRequests++;
                vectors = [Vector(inputs[0].GetString()!.Contains("danificado") ? 0 : 7)];
            }

            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new { model = RagService.EmbeddingModel, vectors })
            };
        }

        private static float[] Vector(int position)
        {
            var vector = new float[384];
            vector[position] = 1;
            return vector;
        }
    }
}
