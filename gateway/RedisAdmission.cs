using StackExchange.Redis;

namespace AiGateway;

internal interface IAdmission
{
    Task<string?> ReserveAsync(RunRequest request, string runId);
    Task SettleAsync(string runId, long? spent);
}

internal sealed class RedisAdmission(IConnectionMultiplexer connection, GatewaySettings settings) : IAdmission
{
    private readonly string _prefix = "{" + settings.Keyspace + "}:";
    private const string Reserve = """
        local now = redis.call('TIME')
        local stamp = tonumber(now[1])
        local hour = math.floor(stamp / 3600)
        local day = math.floor(stamp / 86400)
        local budget = KEYS[1] .. day
        local origin = KEYS[2] .. hour
        local session = KEYS[3] .. hour
        local cost = tonumber(ARGV[4])
        redis.call('ZREMRANGEBYSCORE', KEYS[4], '-inf', stamp)
        redis.call('ZREMRANGEBYSCORE', KEYS[5], '-inf', stamp)
        if redis.call('ZCARD', KEYS[4]) >= tonumber(ARGV[2])
            or redis.call('ZCARD', KEYS[5]) > 0 then return 'concurrency_limit' end
        if tonumber(redis.call('GET', origin) or '0') >= 24
            or tonumber(redis.call('GET', session) or '0') >= 12 then return 'rate_limit' end
        if tonumber(redis.call('GET', budget) or '0') + cost > tonumber(ARGV[3])
            then return 'budget_limit' end
        redis.call('INCRBY', budget, cost)
        redis.call('EXPIRE', budget, 172800)
        redis.call('INCR', origin)
        redis.call('INCR', session)
        redis.call('EXPIRE', origin, 3600)
        redis.call('EXPIRE', session, 3600)
        redis.call('ZADD', KEYS[4], stamp + 60, ARGV[1])
        redis.call('ZADD', KEYS[5], stamp + 60, ARGV[1])
        redis.call('EXPIRE', KEYS[5], 60)
        redis.call('HSET', KEYS[6], 'session', KEYS[5], 'cost', cost, 'budget', budget)
        redis.call('EXPIRE', KEYS[6], 120)
        return 'ok'
        """;

    private const string Settle = """
        local entry = redis.call('HMGET', KEYS[2], 'session', 'cost', 'budget')
        redis.call('ZREM', KEYS[1], ARGV[1])
        if not entry[1] then return end
        redis.call('ZREM', entry[1], ARGV[1])
        local spent = tonumber(ARGV[2])
        if spent >= 0 and redis.call('EXISTS', entry[3]) == 1 then
            redis.call('INCRBY', entry[3], spent - tonumber(entry[2]))
        end
        redis.call('DEL', KEYS[2])
        """;

    public async Task<string?> ReserveAsync(RunRequest request, string runId)
    {
        var result = await connection.GetDatabase().ScriptEvaluateAsync(Reserve,
            [_prefix + "budget:", _prefix + "origin:" + request.Origin + ":", _prefix + "session:" + request.Session + ":",
                _prefix + "running", _prefix + "active:" + request.Session, _prefix + "reservation:" + runId],
            [runId, settings.ConcurrentRuns, settings.DailyBudget, GatewaySettings.ReserveMicroUsd]);

        var status = (string?)result;
        return status == "ok" ? null : status ?? "admission_unavailable";
    }

    public async Task SettleAsync(string runId, long? spent) =>
        await connection.GetDatabase().ScriptEvaluateAsync(Settle,
            [_prefix + "running", _prefix + "reservation:" + runId], [runId, spent ?? -1]);
}
