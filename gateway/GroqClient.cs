using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace AiGateway;

internal sealed record Model(string Id, decimal InputPerMillion, decimal OutputPerMillion)
{
    public static readonly Model Fast = new("openai/gpt-oss-20b", .075m, .30m);
    public static readonly Model Tools = new("openai/gpt-oss-120b", .15m, .60m);
}

internal sealed record Usage(int Input, int Output)
{
    public long Cost(Model model) => (long)Math.Ceiling(Input * model.InputPerMillion + Output * model.OutputPerMillion);
}

internal sealed record ToolCall(string Id, string Name, string Arguments);
internal sealed record Completion(ToolCall? Tool, Usage? Usage);
internal sealed class ProviderException(string code, bool retryable = false, TimeSpan? retryAfter = null) : Exception(code)
{
    public string Code { get; } = code;
    public bool Retryable { get; } = retryable;
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

internal sealed class GroqClient(HttpClient client)
{
    public const string ToolName = "lookup_demo_order";
    private const int MaxStreamCharacters = 256 * 1024;
    private static readonly JsonSerializerOptions RequestJson = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
    };

    private static readonly object[] Tools =
    [
        new
        {
            type = "function",
            function = new
            {
                name = ToolName,
                description = "Find shipping status and the next event for a synthetic order by its ID.",
                parameters = new
                {
                    type = "object",
                    properties = new { order_id = new { type = "string" } },
                    required = new[] { "order_id" },
                    additionalProperties = false
                }
            }
        }
    ];

    public async Task<Completion> CompleteAsync(Model model, IReadOnlyList<object> messages, bool useTools, string? style,
        Func<string, Task> onText, CancellationToken cancellation)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "chat/completions")
        {
            Content = JsonContent.Create(new
            {
                model = model.Id,
                messages,
                stream = true,
                max_completion_tokens = GatewaySettings.OutputTokens,
                include_reasoning = false,
                reasoning_effort = "low",
                temperature = style switch { "precise" => .2m, "creative" => .9m, _ => .5m },
                tools = useTools ? Tools : null,
                tool_choice = useTools ? "auto" : null,
                parallel_tool_calls = useTools ? (bool?)false : null
            }, options: RequestJson)
        };
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation);
        if (!response.IsSuccessStatusCode)
        {
            var retry = response.Headers.RetryAfter;
            var wait = retry?.Delta ?? retry?.Date - DateTimeOffset.UtcNow;
            throw response.StatusCode switch
            {
                HttpStatusCode.TooManyRequests => new ProviderException("provider_rate_limit", true, wait),
                HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout
                    => new ProviderException("provider_unavailable", true, wait),
                _ => new ProviderException("provider_rejected")
            };
        }

        if (response.Content.Headers.ContentType?.MediaType != "text/event-stream")
            throw new ProviderException("invalid_provider_stream");

        await using var stream = await response.Content.ReadAsStreamAsync(cancellation);
        return await ReadCompletionAsync(stream, useTools, onText, cancellation);
    }

    internal static async Task<Completion> ReadCompletionAsync(Stream stream, bool useTools,
        Func<string, Task> onText, CancellationToken cancellation)
    {
        using var reader = new StreamReader(stream, new UTF8Encoding(false, true));
        var id = new StringBuilder();
        var name = new StringBuilder();
        var arguments = new StringBuilder();
        Usage? usage = null;
        var sawFinish = false;
        var expectsTool = false;
        var sawText = false;
        await foreach (var line in ReadLinesAsync(reader, cancellation))
        {
            if (!line.StartsWith("data:", StringComparison.Ordinal))
                continue;

            var data = line[5..].Trim();
            if (data == "[DONE]")
            {
                if (!sawFinish || expectsTool != (id.Length > 0) || (expectsTool && sawText))
                    throw new ProviderException("invalid_provider_stream");
                return new(expectsTool ? new(id.ToString(), name.ToString(), arguments.ToString()) : null, usage);
            }

            using var packet = JsonDocument.Parse(data);
            var root = packet.RootElement;
            if (root.TryGetProperty("error", out _))
                throw new ProviderException("provider_stream_error");

            if (TryReadUsage(root, out var reported))
                usage = reported;

            if (!root.TryGetProperty("choices", out var choices) || choices.GetArrayLength() == 0)
                continue;

            var choice = choices[0];
            if (choice.TryGetProperty("finish_reason", out var finish) && finish.ValueKind == JsonValueKind.String)
            {
                var reason = finish.GetString();
                if (reason is not ("stop" or "tool_calls"))
                    throw new ProviderException(reason == "length" ? "output_limit" : "invalid_provider_stream");
                expectsTool = reason == "tool_calls";
                sawFinish = true;
            }

            if (!choice.TryGetProperty("delta", out var delta))
                continue;

            if (ReadString(delta, "content") is { Length: > 0 } text)
            {
                sawText = true;
                await onText(text);
            }

            if (!delta.TryGetProperty("tool_calls", out var calls) || calls.ValueKind == JsonValueKind.Null)
                continue;

            foreach (var call in calls.EnumerateArray())
            {
                if (!useTools || !call.TryGetProperty("index", out var index) || index.GetInt32() != 0)
                    throw new ProviderException("invalid_tool");

                id.Append(ReadString(call, "id"));
                if (call.TryGetProperty("function", out var function))
                {
                    name.Append(ReadString(function, "name"));
                    arguments.Append(ReadString(function, "arguments"));
                }

                if (id.Length > 128 || name.Length > 128 || arguments.Length > 1024)
                    throw new ProviderException("invalid_tool");
            }
        }

        throw new ProviderException("provider_stream_interrupted");
    }

    private static async IAsyncEnumerable<string> ReadLinesAsync(StreamReader reader,
        [EnumeratorCancellation] CancellationToken cancellation)
    {
        var buffer = new char[4096];
        var line = new StringBuilder();
        var total = 0;
        while (await reader.ReadAsync(buffer.AsMemory(), cancellation) is var read && read > 0)
        {
            total += read;
            if (total > MaxStreamCharacters)
                throw new ProviderException("invalid_provider_stream");

            var start = 0;
            int newline;
            while ((newline = Array.IndexOf(buffer, '\n', start, read - start)) >= 0)
            {
                line.Append(buffer, start, newline - start);
                yield return line.ToString();
                line.Clear();
                start = newline + 1;
            }

            line.Append(buffer, start, read - start);
        }

        if (line.Length > 0)
            yield return line.ToString();
    }

    private static string? ReadString(JsonElement element, string property) =>
        element.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static bool TryReadUsage(JsonElement element, out Usage? usage)
    {
        usage = null;
        if (element.TryGetProperty("x_groq", out var groq) && groq.ValueKind == JsonValueKind.Object)
            element = groq;
        if (!element.TryGetProperty("usage", out var values) || values.ValueKind != JsonValueKind.Object ||
            !values.TryGetProperty("prompt_tokens", out var input) || !input.TryGetInt32(out var inputCount) ||
            !values.TryGetProperty("completion_tokens", out var output) || !output.TryGetInt32(out var outputCount) ||
            inputCount < 0 || outputCount < 0)
            return false;

        usage = new(inputCount, outputCount);
        return true;
    }
}
