using System.Text;
using System.Text.Json;

namespace AiGateway;

internal sealed record GatewaySettings(string ApiKey, string InternalToken, string Redis, long DailyBudget, int ConcurrentRuns,
    string Keyspace = "ai-gateway")
{
    public const int MaxBodyBytes = 48 * 1024;
    public const int OutputTokens = 768;
    public const int ReserveMicroUsd = 25_000;
    public static readonly TimeSpan RunTimeout = TimeSpan.FromSeconds(20);

    public static GatewaySettings Load(IConfiguration configuration)
    {
        var secret = configuration["GATEWAY_INTERNAL_TOKEN"];
        if (string.IsNullOrWhiteSpace(secret) || secret.Length < 32)
            throw new InvalidOperationException("GATEWAY_INTERNAL_TOKEN must contain at least 32 characters.");
        var apiKey = configuration["GROQ_API_KEY"];
        if (string.IsNullOrWhiteSpace(apiKey))
            throw new InvalidOperationException("GROQ_API_KEY is required.");

        return new(apiKey, $"Bearer {secret}", configuration["REDIS_CONNECTION"] ?? "localhost:6379,abortConnect=false",
            Math.Clamp(configuration.GetValue("GATEWAY_DAILY_BUDGET_MICRO_USD", 1_000_000L), 0, 100_000_000),
            Math.Clamp(configuration.GetValue("GATEWAY_CONCURRENT_RUNS", 8), 1, 100),
            configuration["GATEWAY_REDIS_NAMESPACE"] ?? "ai-gateway");
    }
}

internal sealed record ChatMessage(string Role, string Content);

internal sealed record RunRequest(string Profile, string Session, string Origin, ChatMessage[] Messages, string? Style = null)
{
    public bool IsValid()
    {
        if (Profile is not ("fast" or "tools" or "mcp" or "rag") || Style is not (null or "precise" or "balanced" or "creative") ||
            !IsIdentifier(Session) || !IsIdentifier(Origin) ||
            Messages is not { Length: > 0 and <= 7 } || Messages.Length % 2 == 0)
            return false;

        var size = 0;
        for (var index = 0; index < Messages.Length; index++)
        {
            var message = Messages[index];
            if (message is null || message.Role != (index % 2 == 0 ? "user" : "assistant") ||
                string.IsNullOrWhiteSpace(message.Content) || message.Content.Length > 4_000)
                return false;

            size += Encoding.UTF8.GetByteCount(message.Content);
        }

        return size <= 12_000;
    }

    private static bool IsIdentifier(string? value) =>
        value is { Length: 64 } && value.All(char.IsAsciiHexDigit);
}

internal sealed class RunEvents(HttpResponse response, string runId, long startedAt, CancellationToken cancellation)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private int _sequence;

    public long Elapsed => (long)System.Diagnostics.Stopwatch.GetElapsedTime(startedAt).TotalMilliseconds;

    public Task SendAsync(string type, object payload, CancellationToken? token = null, long? timeMs = null) =>
        SendFrameAsync(JsonSerializer.Serialize(
            new { version = 1, runId, sequence = ++_sequence, type, timeMs = timeMs ?? Elapsed, payload }, Json),
            token ?? cancellation);

    private async Task SendFrameAsync(string json, CancellationToken token)
    {
        await response.WriteAsync($"data: {json}\n\n", token);
        await response.Body.FlushAsync(token);
    }
}
