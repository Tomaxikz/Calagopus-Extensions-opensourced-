use super::*;
use serde_json::json;

fn field_id(config: &ParsedConfig, path: &[&str]) -> String {
    config
        .fields
        .iter()
        .find(|field| field.path == path.iter().map(|part| part.to_string()).collect::<Vec<_>>())
        .unwrap()
        .id
        .clone()
}

#[test]
fn env_values_are_rewritten_without_dropping_comments() {
    let content = "# header\nPORT=25565 # keep\nENABLED=true\nNAME=\"old value\"\n";
    let parsed = parse_config(".env", content).unwrap();
    let mut values = HashMap::new();

    values.insert(field_id(&parsed, &["PORT"]), json!(25566));
    values.insert(field_id(&parsed, &["ENABLED"]), json!(false));
    values.insert(field_id(&parsed, &["NAME"]), json!("new value"));

    let updated = apply_config_values(".env", content, &values).unwrap();

    assert_eq!(
        updated,
        "# header\nPORT=25566 # keep\nENABLED=false\nNAME=\"new value\"\n"
    );
}

#[test]
fn yaml_block_values_are_rewritten_without_dropping_following_lines() {
    let content = "server:\n  motd: |\n    hello\n    world\n  enabled: true # keep\n";
    let parsed = parse_config("config.yml", content).unwrap();
    let mut values = HashMap::new();

    values.insert(field_id(&parsed, &["server", "motd"]), json!("next\nline"));
    values.insert(field_id(&parsed, &["server", "enabled"]), json!(false));

    let updated = apply_config_values("config.yml", content, &values).unwrap();

    assert_eq!(
        updated,
        "server:\n  motd: |\n    next\n    line\n  enabled: false # keep\n"
    );
}

#[test]
fn yaml_block_edit_only_changes_the_selected_document() {
    let content = "port: 3\nmessage: | # keep\n  old\n---\nmessage: |\n  untouched\n";
    let parsed = parse_config("config.yml", content).unwrap();
    let values = HashMap::from([
        (field_id(&parsed, &["port"]), json!(25565)),
        (field_id(&parsed, &["message"]), json!("new")),
    ]);

    assert_eq!(
        apply_config_values("config.yml", content, &values).unwrap(),
        "port: 25565\nmessage: | # keep\n  new\n---\nmessage: |\n  untouched\n"
    );
}

#[test]
fn yaml_lossless_editor_rewrites_inline_scalars_and_sequence_values() {
    let content =
        "# header\nserver:\n  host: localhost  # keep host\n  ports:\n    - 25565 # keep port\n";
    let parsed = parse_config("config.yml", content).unwrap();
    let mut values = HashMap::new();

    values.insert(field_id(&parsed, &["server", "host"]), json!("0.0.0.0"));
    values.insert(field_id(&parsed, &["server", "ports", "0"]), json!(25566));

    let updated = apply_config_values("config.yml", content, &values).unwrap();

    assert_eq!(
        updated,
        "# header\nserver:\n  host: 0.0.0.0  # keep host\n  ports:\n    - 25566 # keep port\n"
    );
}

#[test]
fn toml_lossless_editor_rewrites_scalars_without_dropping_comments() {
    let content = "# header\n[server]\nport = 25565 # keep port\nenabled = true\n";
    let parsed = parse_config("config.toml", content).unwrap();
    let mut values = HashMap::new();

    values.insert(field_id(&parsed, &["server", "port"]), json!(25566));
    values.insert(field_id(&parsed, &["server", "enabled"]), json!(false));

    let updated = apply_config_values("config.toml", content, &values).unwrap();

    assert_eq!(
        updated,
        "# header\n[server]\nport = 25566 # keep port\nenabled = false\n"
    );
}

#[test]
fn json_scalar_values_are_rewritten_by_path() {
    let content = r#"{"server":{"port":25565,"enabled":true},"server.port":1,"motd":"hello"}"#;
    let parsed = parse_config("config.json", content).unwrap();
    let mut values = HashMap::new();

    values.insert(field_id(&parsed, &["server", "port"]), json!(25566));
    values.insert(field_id(&parsed, &["server", "enabled"]), json!(false));
    values.insert(field_id(&parsed, &["server.port"]), json!(2));

    let updated = apply_config_values("config.json", content, &values).unwrap();
    let updated: Value = serde_json::from_str(&updated).unwrap();

    assert_eq!(updated["server"]["port"], json!(25566));
    assert_eq!(updated["server"]["enabled"], json!(false));
    assert_eq!(updated["server.port"], json!(2));
    assert_eq!(updated["motd"], json!("hello"));
}

#[test]
fn json_edits_distinguish_numeric_keys_from_array_indices_and_skip_missing_paths() {
    let content = r#"{"00":[{"a/b":1}]}"#;
    let values = HashMap::from([
        ("/00/0/a~1b".into(), json!(2)),
        ("/00/2".into(), json!(3)),
        ("/00/not-an-index".into(), json!(4)),
        ("/0".into(), json!(5)),
    ]);
    let updated = apply_config_values("config.json", content, &values).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&updated).unwrap(),
        json!({"00":[{"a/b":2}]})
    );
}

#[test]
fn json_object_values_are_rewritten_by_path() {
    let content = r#"{"server":{"limits":{"memory":1024,"cpu":100},"enabled":true}}"#;
    let parsed = parse_config("config.json", content).unwrap();
    let mut values = HashMap::new();

    values.insert(
        field_id(&parsed, &["server", "limits"]),
        json!({"memory":2048,"cpu":200}),
    );

    let updated = apply_config_values("config.json", content, &values).unwrap();
    let updated: Value = serde_json::from_str(&updated).unwrap();

    assert_eq!(updated["server"]["limits"]["memory"], json!(2048));
    assert_eq!(updated["server"]["limits"]["cpu"], json!(200));
    assert_eq!(updated["server"]["enabled"], json!(true));
}

#[test]
fn empty_json_root_array_is_editable() {
    let content = "[]";
    let parsed = parse_config("config.json", content).unwrap();

    assert_eq!(parsed.fields.len(), 1);
    assert_eq!(parsed.fields[0].path, Vec::<String>::new());
    assert_eq!(parsed.fields[0].value, json!([]));

    let mut values = HashMap::new();
    values.insert(parsed.fields[0].id.clone(), json!(["Steve"]));

    let updated = apply_config_values("config.json", content, &values).unwrap();
    let updated: Value = serde_json::from_str(&updated).unwrap();

    assert_eq!(updated, json!(["Steve"]));
}

#[test]
fn empty_json_root_object_is_editable() {
    let content = "{}";
    let parsed = parse_config("config.json", content).unwrap();

    assert_eq!(parsed.fields.len(), 1);
    assert_eq!(parsed.fields[0].path, Vec::<String>::new());
    assert_eq!(parsed.fields[0].value, json!({}));

    let mut values = HashMap::new();
    values.insert(parsed.fields[0].id.clone(), json!({"enabled": true}));

    let updated = apply_config_values("config.json", content, &values).unwrap();
    let updated: Value = serde_json::from_str(&updated).unwrap();

    assert_eq!(updated, json!({"enabled": true}));
}

#[test]
fn unchanged_fields_keep_the_original_bytes() {
    for (file, text) in [
        ("config.json", "{\"root\": [1,true], \"name\":\"hello\"}"),
        ("config.yml", "name: \"old\" # label\r\nlist: [a, b]\r\n"),
        ("config.toml", "count = 1_000\r\nname = 'old'"),
        (".env", "export OLD=on  # keep\nZERO=001\n"),
        ("server.properties", "port=0001  \r\nname=old"),
    ] {
        let values = parse_config(file, text)
            .unwrap()
            .fields
            .into_iter()
            .map(|field| (field.id, field.value))
            .collect();
        assert_eq!(
            apply_config_values(file, text, &values).unwrap(),
            text,
            "{file}"
        );
        let stale = HashMap::from([("/missing".into(), json!("unused"))]);
        assert_eq!(
            apply_config_values(file, text, &stale).unwrap(),
            text,
            "{file}"
        );
    }
}

#[test]
fn yaml_blocks_in_lists_preserve_headers_comments_and_adjacent_keys() {
    let text = "items:\r\n  - lore: |- # keep\r\n      old\r\n    slot: 2\r\n  - >- # label\r\n    hello\r\n    world\r\n\r\n# next\r\nsize: 9\r\n";
    let config = parse_config("menu.yml", text).unwrap();
    assert_eq!(config.fields[2].value, "hello world");
    let values = HashMap::from([
        ("/items/0/lore".into(), json!("new\nline")),
        ("/items/1".into(), json!("greeting")),
        ("/size".into(), json!(18)),
    ]);
    let result = apply_config_values("menu.yml", text, &values).unwrap();
    assert_eq!(
        result,
        "items:\r\n  - lore: |- # keep\r\n      new\r\n      line\r\n    slot: 2\r\n  - >- # label\r\n    greeting\r\n\r\n# next\r\nsize: 18\r\n"
    );
    let parsed = parse_config("menu.yml", &result).unwrap();
    assert_eq!(parsed.fields[0].value, "new\nline");
    assert_eq!(parsed.fields[1].value, 2);
    assert_eq!(parsed.fields[2].value, "greeting");
}

#[test]
fn yaml_empty_block_does_not_consume_the_next_key() {
    let values = HashMap::from([("/message".into(), json!("hello"))]);
    let content = "message: |\nport: 42\n";
    assert_eq!(
        parse_config("config.yml", content).unwrap().fields[0].value,
        ""
    );
    assert_eq!(
        apply_config_values("config.yml", content, &values).unwrap(),
        "message: |\n  hello\nport: 42\n"
    );
}

#[test]
fn yaml_edits_keep_strings_in_flow_sequences() {
    let text = "labels: [first, second, 'third', \"fourth\"] # keep\n";
    let values = HashMap::from([
        ("/labels/0".into(), json!("a, b")),
        ("/labels/1".into(), json!("a\nb")),
        ("/labels/2".into(), json!("it's true")),
        ("/labels/3".into(), json!("true")),
    ]);
    let result = apply_config_values("config.yml", text, &values).unwrap();
    assert!(result.ends_with("] # keep\n"));
    let fields = parse_config("config.yml", &result).unwrap().fields;
    assert_eq!(fields.len(), values.len());
    for field in fields {
        assert_eq!(field.value, values[&field.id]);
    }
}

#[test]
fn toml_preserves_dates_float_types_and_layout() {
    let text = "when = 2025-01-02 # comment\r\nratio = 3.0\r\n[more]\r\nvalue = 1_000";
    let edits = HashMap::from([
        ("/when".into(), json!("2026-03-04")),
        ("/ratio".into(), json!(4)),
    ]);
    assert_eq!(
        apply_config_values("config.toml", text, &edits).unwrap(),
        "when = 2026-03-04 # comment\r\nratio = 4.0\r\n[more]\r\nvalue = 1_000"
    );
    let bad_date = HashMap::from([("/when".into(), json!("tomorrow"))]);
    assert!(apply_config_values("config.toml", text, &bad_date).is_err());
}

#[test]
fn env_edits_distinguish_comments_from_hashes_and_newlines_in_values() {
    let text = "export A=   # hello\r\nB=old # note\r\nC='old'\r\nD=finish  ";
    let values = HashMap::from([
        ("A@1".into(), json!("new")),
        ("B@2".into(), json!("a # value")),
        ("C@3".into(), json!("first\nNEXT=2")),
        ("D@4".into(), json!("true")),
    ]);
    let result = apply_config_values(".env", text, &values).unwrap();
    assert_eq!(
        result,
        "export A=   new # hello\r\nB=\"a # value\" # note\r\nC=\"first\\nNEXT=2\"\r\nD=\"true\"  "
    );
    let fields = parse_config(".env", &result).unwrap().fields;
    assert_eq!(fields.len(), values.len());
    for field in fields {
        assert_eq!(field.value, values[&field.id]);
    }
}

#[test]
fn properties_preserve_escaped_separators_and_repeated_keys() {
    let text = "a\\:b=one  \r\na\\:b: two\r\nk\\=2=keep";
    let edits = HashMap::from([("a\\:b@2".into(), json!("three # value"))]);
    assert_eq!(
        apply_config_values("server.properties", text, &edits).unwrap(),
        "a\\:b=one  \r\na\\:b: three # value\r\nk\\=2=keep"
    );
}

#[test]
fn yaml_explicit_indents_and_leading_spaces_survive_edits() {
    let source = "note: |2- # keep\n    padded\n  ordinary\nnext: 1\n";
    let config = parse_config("config.yml", source).unwrap();
    assert_eq!(config.fields[0].value, "  padded\nordinary");
    let values = HashMap::from([("/note".into(), json!("  replacement\ntext"))]);
    let result = apply_config_values("config.yml", source, &values).unwrap();
    assert_eq!(
        result,
        "note: |2- # keep\n    replacement\n  text\nnext: 1\n"
    );

    let implicit = "note: |- # keep\n  before\nnext: 1\n";
    let edited = apply_config_values("config.yml", implicit, &values).unwrap();
    assert!(edited.contains("# keep"));
    assert!(edited.ends_with("next: 1\n"));
    assert_eq!(
        parse_config("config.yml", &edited).unwrap().fields[0].value,
        values["/note"]
    );
}

#[test]
fn yaml_folded_paragraphs_and_blank_lines_respect_chomping() {
    let source = "note: >+ # keep\n  first\n  line\n\n\n  second\n\nblank: |+\n\nlast: 3\n";
    let config = parse_config("config.yml", source).unwrap();
    assert_eq!(config.fields[0].value, "first line\n\nsecond\n\n");
    assert_eq!(config.fields[1].value, "\n");
}

#[test]
fn apostrophe_inside_env_word_does_not_hide_the_comment() {
    let text = "TITLE=It's here # keep\n";
    let parsed = parse_config(".env", text).unwrap();
    assert_eq!(parsed.fields[0].value, "It's here");
    let values = HashMap::from([("TITLE@1".into(), json!("new"))]);
    assert_eq!(
        apply_config_values(".env", text, &values).unwrap(),
        "TITLE=new # keep\n"
    );
}
