using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Aip.Infrastructure.Postgres;
using Aip.Modules.Knowledge;
using Aip.Modules.Knowledge.Domain;
using Npgsql;
using NpgsqlTypes;

// Used only by the M01 integration harness against its disposable database.
using var credentials = JsonDocument.Parse(File.ReadAllText("/state/secrets.json"));
var connectionString = new NpgsqlConnectionStringBuilder
{
    Host = "postgres",
    Database = "aip_i1",
    Username = "aip_owner",
    Password = credentials.RootElement.GetProperty("owner_password").GetString(),
}.ConnectionString;
await using var provision = NpgsqlDataSource.Create(connectionString);
using var connections = new PostgresConnections(connectionString);

var orgA = Id("a");
var orgB = Id("b");
var admin = Id("1");
var architect = Id("2");
var reader = Id("3");
var outsider = Id("4");
await Create(orgA, "a", "1", admin, architect, reader, "restricted", "es-CO", publish: true);
await Create(orgA, "a", "2", admin, architect, reader, "internal", "es-CO", publish: false);
await Create(orgB, "b", "1", architect, admin, outsider, "confidential", "en-US", publish: true);
Console.WriteLine("M01: 3 synthetic snapshots recorded through the domain and PostgreSQL adapter.");

async Task Create(Guid org, string prefix, string index, Guid owner, Guid reviewActor, Guid readActor,
    string sourceClassification, string language, bool publish)
{
    var key = prefix + index;
    var document = Id("1" + key);
    var version = Id("2" + key);
    var source = Id("3" + key);
    var category = Id("4" + key);
    var run = Id("5" + key);
    var approval = Id("6" + key);
    var review = Id("7" + key);
    var authority = Id("8" + key);
    var publication = Id("9" + key);
    var commit = new string(prefix[0], 40);
    var path = "docs/" + key + ".md";
    var title = key switch
    {
        "a1" => "Manual sintético A",
        "a2" => "Borrador sintético A",
        _ => "Synthetic document B",
    };
    var markdown = "## " + title + "\r\n\r\n"
                   + "Texto de prueba " + key + ". <strong data-fixture=\"inert\">HTML literal</strong>\r\n"
                   + "![Contenido remoto](https://fixture.invalid/never-loaded.png)\r\n";
    var bytes = Encoding.UTF8.GetBytes(markdown);
    var header = Encoding.ASCII.GetBytes(FormattableString.Invariant($"blob {bytes.Length}\0"));
    var blob = Convert.ToHexStringLower(SHA1.HashData(header.Concat(bytes).ToArray()));
    var snapshot = DocumentSnapshot.Create(org, document, source, "1.0", language, "internal", commit, blob, path, bytes);

    await Execute("""
        INSERT INTO knowledge.sources (organization_id, id, repo, authorized_ref, allowed_prefixes, classification)
        VALUES (@org, @source, @repository, 'refs/heads/main', ARRAY['docs'], @classification::knowledge.classification);
        INSERT INTO knowledge.categories (organization_id, id, slug, labels)
        VALUES (@org, @category, @key, '{"es-CO":"Pruebas","en-US":"Tests"}');
        INSERT INTO knowledge.document_sync_runs (organization_id, id, source_id, actor_id, commit_sha,
            idempotency_key, request_sha256, state, fencing_token, lease_until, finished_at, correlation_id)
        VALUES (@org, @run, @source, @admin, @commit, @run, @hash, 'succeeded', gen_random_uuid(), now(), now(), @key);
        """, ("org", org), ("source", source), ("repository", $"https://fixture.invalid/{key}"),
        ("category", category), ("key", key), ("run", run), ("admin", admin),
        ("commit", commit), ("hash", snapshot.Sha256), ("classification", sourceClassification));

    await using (var db = new DbSession(connections))
    {
        await db.Begin(admin);
        await db.SelectOrganization(org);
        IKnowledgeSnapshots storage = new PostgresKnowledgeSnapshots(db);
        await storage.AddDocument(new(org, document, key, category, owner, "internal"));
        await storage.Append(new(version, run, title, "D0", snapshot), "m01-" + key);
        await db.Commit();
    }

    await Grant(org, document, key == "b1" ? null : version, readActor, "read");
    if (publish)
    {
        await Execute("""
            INSERT INTO knowledge.governance_authorities (organization_id, id, subject_id, risk, evidence_ref)
            VALUES (@org, @authority, @owner, 'D0', 'fixture:authority');
            INSERT INTO knowledge.document_reviews (organization_id, id, version_id, actor_id, verdict, evidence_ref)
            VALUES (@org, @review, @version, @reviewer, 'accepted', 'fixture:review');
            INSERT INTO knowledge.document_approvals (organization_id, id, version_id, review_id, authority_id, actor_id, evidence_ref)
            VALUES (@org, @approval, @version, @review, @authority, @owner, 'fixture:approval');
            INSERT INTO knowledge.document_publications
                (organization_id, id, document_id, version_id, approval_id, language, audience, actor_id)
            VALUES (@org, @publication, @document, @version, @approval, @language, 'internal', @reviewer);
            """, ("org", org), ("authority", authority), ("owner", owner), ("review", review),
            ("version", version), ("reviewer", reviewActor), ("approval", approval), ("publication", publication),
            ("document", document), ("language", language));
    }

    if (key == "a1")
    {
        await Grant(org, document, null, admin, "read");
        await Execute("""
            INSERT INTO knowledge.collections (organization_id, id, slug, labels)
            VALUES (@org, @collection, 'samples', '{"es-CO":"Ejemplos","en-US":"Samples"}');
            INSERT INTO knowledge.collection_documents (organization_id, collection_id, document_id)
            VALUES (@org, @collection, @document);
            """, ("org", org), ("collection", Id("c1")), ("document", document));
    }
    if (key == "a2")
    {
        await Grant(org, document, version, architect, "read");
        await Grant(org, document, version, architect, "review");
    }
}

Task Grant(Guid org, Guid document, Guid? version, Guid subject, string permission) => Execute("""
    INSERT INTO knowledge.document_access_policies
        (organization_id, id, document_id, version_id, subject_id, permission, audience)
    VALUES (@org, gen_random_uuid(), @document, @version, @subject, @permission, 'internal')
    """, ("org", org), ("document", document), ("version", version),
    ("subject", subject), ("permission", permission));

async Task Execute(string sql, params (string Name, object? Value)[] parameters)
{
    await using var command = provision.CreateCommand(sql);
    foreach (var (name, value) in parameters)
        command.Parameters.Add(value is null
            ? new NpgsqlParameter(name, NpgsqlDbType.Unknown) { Value = DBNull.Value }
            : new NpgsqlParameter(name, value));
    await command.ExecuteNonQueryAsync();
}

static Guid Id(string suffix) => Guid.Parse("00000000-0000-4000-8000-" + suffix.PadLeft(12, '0'));
