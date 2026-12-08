using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;
using StackExchange.Redis;

namespace AiGateway;

internal sealed record KnowledgeChunk(string Id, string Title, string Excerpt);
internal sealed record RetrievedSource(string Id, string Title, string Excerpt, double Score);

internal sealed class RagService
{
    internal const string EmbeddingModel = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2";
    private const string CorpusVersion = "logistics-minilm-v1";
    private const int Dimensions = 384;
    internal const int ResultCount = 3;
    private const double MinimumSimilarity = 0.45;

    private static readonly KnowledgeChunk[] Corpus =
    [
        new("S1", "Objeto avariado", "Se o pedido chegar danificado, abra um chamado de avaria em até 48 horas após a entrega. Envie uma foto do produto e uma foto da embalagem. Guarde a embalagem até a análise."),
        new("S2", "Primeira tentativa de entrega", "Se ninguém estiver disponível, a transportadora realiza até duas novas tentativas em dias úteis. O novo evento aparece após a atualização da rota."),
        new("S3", "Endereço de entrega", "Alterações de endereço são permitidas enquanto o pedido estiver em separação. Após o despacho, o endereço só pode ser corrigido pelo suporte antes da primeira tentativa."),
        new("S4", "Rastreamento sem atualização", "O rastreamento pode ficar sem novos eventos por até 24 horas durante o transporte. Depois desse prazo, solicite uma verificação com o número do pedido."),
        new("S5", "Prazo de reembolso", "O reembolso é solicitado após o recebimento e a avaliação da devolução. Em cartões, o crédito pode levar até duas faturas conforme o emissor."),
        new("S6", "Pedido entregue a terceiros", "Uma pessoa autorizada pode receber o pedido no endereço informado. Se o rastreio indicar entrega desconhecida, consulte o comprovante e acione o suporte.")
    ];

    private readonly IDatabase _database;
    private readonly IHttpClientFactory _clients;
    private readonly IConfiguration _configuration;
    private readonly string _index;
    private readonly string _prefix;
    private Lazy<Task> _ingestion;

    public RagService(IConnectionMultiplexer redis, GatewaySettings settings, IHttpClientFactory clients, IConfiguration configuration)
    {
        _database = redis.GetDatabase();
        _clients = clients;
        _configuration = configuration;
        _index = settings.Keyspace + ":idx:" + CorpusVersion;
        _prefix = settings.Keyspace + ":rag:" + CorpusVersion + ":chunk:";
        _ingestion = CreateIngestion();
    }

    public async Task<float[]> EmbedQueryAsync(string query, CancellationToken cancellation)
    {
        var actual = query.Trim();
        var request = actual.Length <= 2000 ? actual : actual[..2000];
        var vectors = await EmbedAsync("query", [request], cancellation);
        return vectors[0];
    }

    public async Task<IReadOnlyList<RetrievedSource>> FindAsync(float[] vector, CancellationToken cancellation)
    {
        var ingestion = Volatile.Read(ref _ingestion);
        try
        {
            await ingestion.Value.WaitAsync(cancellation);
            var raw = await _database.ExecuteAsync("FT.SEARCH", _index,
                $"*=>[KNN {ResultCount} @embedding $vector AS distance]",
                "SORTBY", "distance", "RETURN", 1, "distance", "LIMIT", 0, ResultCount,
                "PARAMS", 2, "vector", Encode(vector), "DIALECT", 2).WaitAsync(cancellation);
            var items = (RedisResult[]?)raw ?? [];
            var results = new List<RetrievedSource>(ResultCount);
            for (var offset = 1; offset + 1 < items.Length; offset += 2)
            {
                var key = (string?)items[offset];
                var fields = (RedisResult[]?)items[offset + 1];
                if (key is null || !key.StartsWith(_prefix, StringComparison.Ordinal) || fields?.Length != 2 ||
                    !double.TryParse((string?)fields[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var distance) ||
                    !double.IsFinite(distance) || 1 - distance < MinimumSimilarity)
                    continue;

                var chunk = Array.Find(Corpus, candidate => candidate.Id == key[_prefix.Length..]);
                if (chunk is not null)
                    results.Add(new(chunk.Id, chunk.Title, chunk.Excerpt, Math.Round(Math.Clamp(1 - distance, 0, 1), 3)));
            }

            return results;
        }
        catch (RedisException)
        {
            throw new ProviderException("retrieval_unavailable");
        }
        finally
        {
            if (ingestion.IsValueCreated && ingestion.Value.IsFaulted)
                Interlocked.CompareExchange(ref _ingestion, CreateIngestion(), ingestion);
        }
    }

    private Lazy<Task> CreateIngestion() => new(IngestAsync);

    private async Task IngestAsync()
    {
        if (await _database.KeyExistsAsync(_index + ":ready"))
            return;

        try
        {
            await _database.ExecuteAsync("FT.CREATE", _index, "ON", "HASH", "PREFIX", 1, _prefix, "SCHEMA",
                "embedding", "VECTOR", "FLAT", 6, "TYPE", "FLOAT32", "DIM", Dimensions, "DISTANCE_METRIC", "COSINE");
        }
        catch (RedisServerException exception) when (exception.Message.Contains("Index already exists", StringComparison.OrdinalIgnoreCase)) { }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var vectors = await EmbedAsync("passage", Corpus.Select(chunk => $"{chunk.Title}. {chunk.Excerpt}").ToArray(), timeout.Token);
        var batch = _database.CreateBatch();
        var writes = Corpus.Select((chunk, index) =>
            batch.HashSetAsync(_prefix + chunk.Id, "embedding", Encode(vectors[index]))).ToArray();
        batch.Execute();
        await Task.WhenAll(writes);
        await _database.StringSetAsync(_index + ":ready", "1");
    }

    private async Task<float[][]> EmbedAsync(string kind, string[] inputs, CancellationToken cancellation)
    {
        if (!Uri.TryCreate(_configuration["EMBEDDINGS_INTERNAL_URL"], UriKind.Absolute, out var endpoint) ||
            endpoint.Scheme is not ("http" or "https") ||
            _configuration["EMBEDDINGS_INTERNAL_TOKEN"] is not { Length: >= 32 } token)
            throw new ProviderException("embedding_unavailable");

        try
        {
            using var client = _clients.CreateClient("private-services");
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(endpoint, "/embed"))
            {
                Content = JsonContent.Create(new { kind, inputs })
            };
            request.Headers.Authorization = new("Bearer", token);
            using var response = await client.SendAsync(request, cancellation);
            if (!response.IsSuccessStatusCode)
                throw new ProviderException("embedding_unavailable");

            var result = await response.Content.ReadFromJsonAsync<EmbeddingResponse>(cancellation);
            if (result?.Model != EmbeddingModel || result.Vectors is not { } vectors || vectors.Length != inputs.Length ||
                vectors.Any(vector => vector is not { Length: Dimensions } || vector.Any(value => !float.IsFinite(value))))
                throw new ProviderException("embedding_invalid_response");

            return vectors;
        }
        catch (Exception exception) when (exception is HttpRequestException or JsonException
            || (exception is OperationCanceledException && !cancellation.IsCancellationRequested))
        {
            throw new ProviderException("embedding_unavailable");
        }
    }

    private static byte[] Encode(float[] vector) => MemoryMarshal.AsBytes(vector.AsSpan()).ToArray();
    private sealed record EmbeddingResponse(string Model, float[][] Vectors);
}
