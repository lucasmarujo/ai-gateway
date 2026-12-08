using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ModelContextProtocol;
using ModelContextProtocol.Client;
using ModelContextProtocol.Server;
using System.ComponentModel;

namespace AiGateway;

internal sealed record DemoOrder(string Id, string Status, string DeliveryWindow, string NextEvent);

internal static class OrderCatalog
{
    private static readonly Dictionary<string, DemoOrder> Orders = new(StringComparer.OrdinalIgnoreCase)
    {
        ["DEMO-2048"] = new("DEMO-2048", "Em rota de entrega", "Hoje, das 14h às 18h", "Confirmação de entrega"),
        ["DEMO-1027"] = new("DEMO-1027", "Em separação", "Próximo dia útil", "Coleta pela transportadora")
    };

    public static DemoOrder Lookup(string id) => Orders.TryGetValue(id, out var order)
        ? order
        : new("unknown", "Pedido sintético não encontrado", "", "");

    public static string? InspectableId(string id) => Orders.TryGetValue(id, out var order) ? order.Id : null;

    public static string ReadOrderId(ToolCall tool)
    {
        if (tool.Name != GroqClient.ToolName)
            throw new ProviderException("invalid_tool");

        try
        {
            using var payload = JsonDocument.Parse(tool.Arguments);
            var root = payload.RootElement;
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 1 ||
                !root.TryGetProperty("order_id", out var id) || id.ValueKind != JsonValueKind.String ||
                id.GetString() is not { Length: > 0 and <= 32 } orderId)
                throw new ProviderException("invalid_tool");

            return orderId;
        }
        catch (JsonException)
        {
            throw new ProviderException("invalid_tool");
        }
    }
}

[McpServerToolType]
internal sealed class McpCatalogTools
{
    [McpServerTool(Name = GroqClient.ToolName, ReadOnly = true, Destructive = false, OpenWorld = false, UseStructuredContent = true)]
    [Description("Consult a synthetic order and return its delivery status.")]
    public static DemoOrder Lookup([Description("Synthetic order ID")] string order_id) =>
        order_id.Length is > 0 and <= 32 ? OrderCatalog.Lookup(order_id) : OrderCatalog.Lookup("");
}

internal static class McpCatalogHost
{
    public static WebApplication Create(WebApplicationBuilder builder)
    {
        var secret = builder.Configuration["MCP_INTERNAL_TOKEN"];
        if (secret?.Length is not >= 32)
            throw new InvalidOperationException("MCP_INTERNAL_TOKEN must contain at least 32 characters.");

        builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 16 * 1024);
        builder.Services.AddMcpServer().WithHttpTransport().WithTools<McpCatalogTools>();
        var app = builder.Build();
        var expected = Hash("Bearer " + secret);
        app.Use(async (context, next) =>
        {
            if (!CryptographicOperations.FixedTimeEquals(expected, Hash(context.Request.Headers.Authorization.ToString())))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }

            await next(context);
        });
        app.MapMcp("/mcp");
        return app;
    }

    private static byte[] Hash(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
}

internal sealed class McpCatalogClient(IHttpClientFactory clients, IConfiguration configuration)
{
    public async Task<DemoOrder> LookupAsync(string orderId, Func<Task> onDiscovered, CancellationToken cancellation)
    {
        if (!Uri.TryCreate(configuration["MCP_INTERNAL_URL"], UriKind.Absolute, out var endpoint) ||
            endpoint.Scheme is not ("http" or "https") ||
            configuration["MCP_INTERNAL_TOKEN"] is not { Length: >= 32 } token)
            throw new ProviderException("mcp_unavailable");

        try
        {
            using var http = clients.CreateClient("private-services");
            var transport = new HttpClientTransport(new HttpClientTransportOptions
            {
                Endpoint = endpoint,
                TransportMode = HttpTransportMode.StreamableHttp,
                ConnectionTimeout = TimeSpan.FromSeconds(4),
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = "Bearer " + token }
            }, http);

            await using var client = await McpClient.CreateAsync(transport, cancellationToken: cancellation);
            var tools = await client.ListToolsAsync(new ModelContextProtocol.Protocol.ListToolsRequestParams(), cancellation);
            if (!tools.Tools.Any(tool => tool.Name == GroqClient.ToolName))
                throw new ProviderException("mcp_tool_missing");

            await onDiscovered();
            var result = await client.CallToolAsync(GroqClient.ToolName,
                new Dictionary<string, object?> { ["order_id"] = orderId }, cancellationToken: cancellation);
            if (result.IsError == true ||
                result.StructuredContent?.Deserialize<DemoOrder>(new JsonSerializerOptions(JsonSerializerDefaults.Web)) is not { } order ||
                order.Status is not { Length: > 0 and <= 100 } ||
                order.Id is not { Length: > 0 and <= 32 } ||
                order.DeliveryWindow is not { Length: <= 100 } ||
                order.NextEvent is not { Length: <= 100 })
                throw new ProviderException("mcp_invalid_result");

            return order;
        }
        catch (Exception exception) when (exception is McpException or HttpRequestException or JsonException)
        {
            throw new ProviderException("mcp_unavailable");
        }
    }
}
