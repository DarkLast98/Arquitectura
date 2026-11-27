using Aip.Modules.Knowledge;
using Aip.Modules.Knowledge.Domain;
using YamlDotNet.Core;
using YamlDotNet.Core.Events;

namespace Aip.Infrastructure.Knowledge;

public sealed class MarkdownEditorialMetadataReader : IEditorialMetadataReader
{
    public EditorialMetadata? Read(string markdown)
    {
        using var text = new StringReader(markdown);
        if (text.ReadLine()?.TrimStart('\uFEFF') != "---")
            return null;
        using var yaml = new StringWriter();
        while (text.ReadLine() is { } line)
        {
            if (line is "---" or "...")
                return Parse(yaml.ToString());
            yaml.WriteLine(line);
        }
        return null;
    }

    private static EditorialMetadata? Parse(string frontMatter)
    {
        try
        {
            var parser = new Parser(new StringReader(frontMatter));
            parser.Consume<StreamStart>();
            parser.Consume<DocumentStart>();
            var mapping = parser.Consume<MappingStart>();
            if (!Plain(mapping))
                return null;

            var fields = new Dictionary<string, string>(StringComparer.Ordinal);
            while (!parser.TryConsume<MappingEnd>(out _))
            {
                var name = parser.Consume<Scalar>();
                var value = parser.Consume<Scalar>();
                var text = value.Style == ScalarStyle.Plain && value.Value is "~" or "null" or "Null" or "NULL" ? "" : value.Value;
                if (!Plain(name) || !Plain(value) || !fields.TryAdd(name.Value, text))
                    return null;
            }
            parser.Consume<DocumentEnd>();
            parser.Consume<StreamEnd>();

            string Field(string key) => fields.GetValueOrDefault(key, "");
            var key = Field("id");
            var title = Field("title");
            var category = Field("category");
            var version = Field("version");
            var language = Field("language");
            var classification = Field("classification");
            var risk = Field("risk");
            if (!Guid.TryParseExact(Field("owner"), "D", out var owner) || owner == Guid.Empty
                || !ValidText(key) || !ValidText(title) || !ValidText(category) || !ValidText(version) || version.Length > 128
                || !DocumentMetadata.IsLanguage(language) || !DocumentMetadata.IsClassification(classification)
                || risk is not ("D0" or "D1" or "D2" or "D3" or "D4"))
                return null;
            return new(key, title, owner, category, version, language, classification, risk);
        }
        catch (YamlException) { return null; }
    }

    private static bool ValidText(string value) => !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);
    private static bool Plain(NodeEvent node) => node.Anchor.IsEmpty && node.Tag.IsEmpty;
}
