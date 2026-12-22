// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engine-check <lists dir> <cases.json>: loads the three list files the way Sumo's AdblockEngine does
// (chrome/browser/sumo_shields/adblock_engine.cc) and prints a JSON report: how many rules of each kind the
// engine reads, how many scriptlet rules have their code in the library, and the verdict on every case.
use adblock::lists::{parse_filter, FilterSet, ParseOptions, ParsedLine};
use adblock::request::Request;
use adblock::resources::Resource;
use adblock::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::{env, fs, path::Path, process};

#[derive(Deserialize)]
struct Cases {
    /// [url, page, request type]
    block: Vec<[String; 3]>,
    allow: Vec<[String; 3]>,
    /// page -> texts its injected script must hold
    scripts: BTreeMap<String, Vec<String>>,
}

#[derive(Default, Serialize)]
struct Counts {
    bytes: usize,
    network: usize,
    cosmetic: usize,
    scriptlet: usize,
    unread: usize,
}

#[derive(Serialize)]
struct Report {
    lists: BTreeMap<&'static str, Counts>,
    resources: usize,
    /// scriptlet names the rules use that the library does not have: name -> rules
    scriptlets_without_code: BTreeMap<String, usize>,
    /// cases whose verdict is wrong
    wrong: Vec<String>,
    cases: usize,
}

fn die(what: &str, e: impl std::fmt::Display) -> ! {
    eprintln!("engine-check: {what}: {e}");
    process::exit(2)
}

fn blocked(engine: &Engine, url: &str, page: &str, kind: &str) -> bool {
    let request = Request::new(url, page, kind, "get")
        .unwrap_or_else(|e| die(url, format!("{e:?}")));
    let r = engine.check_network_request(&request);
    r.should_block()
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let [_, dir, cases] = &args[..] else {
        die("usage", "engine-check <lists dir> <cases.json>")
    };
    let read = |p: &Path| {
        fs::read_to_string(p).unwrap_or_else(|e| die(&p.display().to_string(), e))
    };
    let dir = Path::new(dir);
    let cases: Cases = serde_json::from_str(&read(Path::new(cases))).unwrap_or_else(|e| die("cases", e));
    let resources: Vec<Resource> = serde_json::from_str(&read(&dir.join("sumo_resources.json")))
        .unwrap_or_else(|e| die("sumo_resources.json", e));
    let mut code: HashSet<&str> = HashSet::new();
    for r in &resources {
        code.insert(&r.name);
        code.extend(r.aliases.iter().map(String::as_str));
    }

    let mut lists = BTreeMap::new();
    let mut without_code: BTreeMap<String, usize> = BTreeMap::new();
    let mut combined = String::new();
    for name in ["sumo_filters.txt", "sumo_scriptlets.txt"] {
        let text = read(&dir.join(name));
        let mut c = Counts { bytes: text.len(), ..Default::default() };
        for line in text.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('!') || line.starts_with("[Adblock") {
                continue;
            }
            match parse_filter(line, false, ParseOptions::default()) {
                Ok(ParsedLine::Network(_)) => c.network += 1,
                Ok(ParsedLine::Cosmetic(_)) => match line.split_once("#+js(") {
                    None => c.cosmetic += 1,
                    Some((_, args)) => {
                        c.scriptlet += 1;
                        let js = args.split([',', ')']).next().unwrap_or("").trim();
                        if !js.is_empty() && !code.contains(js) && !code.contains(format!("{js}.js").as_str()) {
                            *without_code.entry(js.to_string()).or_default() += 1;
                        }
                    }
                },
                Err(_) => c.unread += 1,
            }
        }
        lists.insert(name, c);
        combined.push('\n');
        combined.push_str(&text);
    }

    let mut set = FilterSet::new(false);
    set.add_filter_list(combined, ParseOptions::default());
    let mut engine = Engine::new_with_filter_set(set);
    let resource_count = resources.len();
    engine.use_resources(resources);

    let mut wrong = Vec::new();
    for [url, page, kind] in &cases.block {
        if !blocked(&engine, url, page, kind) {
            wrong.push(format!("not blocked: {kind} {url} on {page}"));
        }
    }
    for [url, page, kind] in &cases.allow {
        if blocked(&engine, url, page, kind) {
            wrong.push(format!("blocked: {kind} {url} on {page}"));
        }
    }
    for (page, texts) in &cases.scripts {
        let script = engine.url_cosmetic_resources(page).injected_script;
        for t in texts.iter().filter(|t| !script.contains(t.as_str())) {
            wrong.push(format!("no {t} in the script for {page} ({} bytes)", script.len()));
        }
    }
    let report = Report {
        lists,
        resources: resource_count,
        scriptlets_without_code: without_code,
        cases: cases.block.len() + cases.allow.len() + cases.scripts.len(),
        wrong,
    };
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
