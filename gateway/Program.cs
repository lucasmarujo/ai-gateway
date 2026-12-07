using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AiGateway;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);
if (builder.Configuration["GATEWAY_ROLE"] == "mcp")
{
    await using var catalog = McpCatalogHost.Create(builder);
    await catalog.RunAsync();
    return;
}

var settings = GatewaySettings.Load(builder.Configuration);
await using var redis = await ConnectionMultiplexer.ConnectAsync(settings.Redis);
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = GatewaySettings.MaxBodyBytes);
builder.Services.AddSingleton(settings);
builder.Services.AddSingleton<IAdmission, RedisAdmission>();
builder.Services.AddSingleton<IConnectionMultiplexer>(redis);
builder.Services.AddScoped<RunExecutor>();
builder.Services.AddSingleton<RagService>();
builder.Services.AddSingleton<McpCatalogClient>();
builder.Services.AddHttpClient("private-services", client =>
{
    client.Timeout = TimeSpan.FromSeconds(10);
    client.MaxResponseContentBufferSize = 128 * 1024;
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    ConnectTimeout = TimeSpan.FromSeconds(3),
    PooledConnectionLifetime = TimeSpan.FromMinutes(5)
});
builder.Services.AddHttpClient<GroqClient>(client =>
{
    client.BaseAddress = new Uri("https://api.groq.com/openai/v1/");
    client.DefaultRequestHeaders.Authorization = new("Bearer", settings.ApiKey);
    client.Timeout = Timeout.InfiniteTimeSpan;
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    ConnectTimeout = TimeSpan.FromSeconds(4),
    PooledConnectionLifetime = TimeSpan.FromMinutes(5)
});

builder.Services.AddOpenTelemetry().ConfigureResource(resource => resource.AddService("ai-gateway"))
    .WithTracing(tracing =>
    {
        tracing.AddSource(RunExecutor.TelemetryName);
        if (builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"] is not null)
            tracing.AddOtlpExporter();
    })
    .WithMetrics(metrics =>
    {
        metrics.AddMeter(RunExecutor.TelemetryName);
        if (builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"] is not null)
            metrics.AddOtlpExporter();
    });

var app = builder.Build();
var expectedToken = SHA256.HashData(Encoding.UTF8.GetBytes(settings.InternalToken));
app.MapPost("/internal/runs", async (HttpContext context, IAdmission admission, RunExecutor executor) =>
{
    var suppliedToken = SHA256.HashData(Encoding.UTF8.GetBytes(context.Request.Headers.Authorization.ToString()));
    if (!CryptographicOperations.FixedTimeEquals(suppliedToken, expectedToken))
    {
        await WriteError(context, 401, "unauthorized");
        return;
    }

    RunRequest? request;
    try { request = await context.Request.ReadFromJsonAsync<RunRequest>(context.RequestAborted); }
    catch (JsonException) { request = null; }
    catch (BadHttpRequestException exception) when (exception.StatusCode == 413)
    {
        await WriteError(context, 413, "invalid_request");
        return;
    }
    catch (InvalidOperationException) { request = null; }

    if (request is null || !request.IsValid())
    {
        await WriteError(context, 400, "invalid_request");
        return;
    }

    string? denial;
    var runId = Guid.NewGuid().ToString("N");
    var startedAt = Stopwatch.GetTimestamp();
    using var trace = RunExecutor.Traces.StartActivity("gateway.run");
    try
    {
        using var admissionTrace = RunExecutor.Traces.StartActivity("gateway.admission");
        denial = await admission.ReserveAsync(request, runId).WaitAsync(context.RequestAborted);
        admissionTrace?.SetTag("gateway.outcome", denial ?? "accepted");
    }
    catch (RedisException)
    {
        trace?.SetStatus(ActivityStatusCode.Error, "admission_unavailable");
        await WriteError(context, 503, "admission_unavailable");
        return;
    }

    if (denial is not null)
    {
        trace?.SetTag("gateway.outcome", denial);
        await WriteError(context, 429, denial);
        return;
    }

    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
    deadline.CancelAfter(GatewaySettings.RunTimeout);
    context.Response.ContentType = "text/event-stream; charset=utf-8";
    context.Response.Headers.CacheControl = "no-store, no-transform";
    context.Response.Headers["X-Accel-Buffering"] = "no";
    context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpResponseBodyFeature>()?.DisableBuffering();

    long? settledUsage = null;
    try
    {
        var writer = new RunEvents(context.Response, runId, startedAt, deadline.Token);
        settledUsage = await executor.ExecuteAsync(request, writer, writer.Elapsed, context.RequestAborted, deadline.Token);
    }
    finally
    {
        try { await admission.SettleAsync(runId, settledUsage); }
        catch (RedisException)
        {
            app.Logger.LogWarning("Failed to settle reservation for run {RunId}", runId);
        }
    }
});

await app.RunAsync();

static Task WriteError(HttpContext context, int status, string error)
{
    context.Response.StatusCode = status;
    context.Response.Headers.CacheControl = "no-store";
    return context.Response.WriteAsJsonAsync(new { error }, context.RequestAborted);
}

public partial class Program;
