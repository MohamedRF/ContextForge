use crate::Node;
use std::collections::BTreeMap;

pub(crate) struct NameIndex {
    names: BTreeMap<(String, String), Vec<String>>,
}
impl NameIndex {
    pub fn new(nodes: &BTreeMap<String, Node>) -> Self {
        let mut names: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for node in nodes.values().filter(|node| {
            !node.contains_errors && matches!(node.kind.as_str(), "function" | "method")
        }) {
            if node.name.chars().count() >= 256 {
                continue;
            }
            // Receiver expressions never fall back to matching just the final method name.
            if node.kind == "function" {
                names
                    .entry((node.language.clone(), node.name.clone()))
                    .or_default()
                    .push(node.id.clone());
            }
            if node.qualified_name.contains("::") {
                names
                    .entry((node.language.clone(), node.qualified_name.clone()))
                    .or_default()
                    .push(node.id.clone());
            }
        }
        for ids in names.values_mut() {
            ids.sort();
            ids.dedup();
        }
        Self { names }
    }
    pub fn call_target(&self, language: &str, expression: &str) -> Option<String> {
        if !expression
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | ':' | '.'))
        {
            return None;
        }
        let normalized = expression.replace('.', "::");
        let targets = self.names.get(&(language.to_owned(), normalized))?;
        if targets.len() == 1 {
            targets.first().cloned()
        } else {
            None
        }
    }
}

pub(crate) fn import_target(
    path: &str,
    language: &str,
    text: &str,
    nodes: &BTreeMap<String, Node>,
) -> Option<String> {
    // Candidate module paths in preference order. Python `from` imports try
    // `<module>/<name>` (submodule) before `<module>` (package/object).
    let modules: Vec<String> = match language {
        "typescript" | "javascript" => {
            let quote = text.find(['\'', '"'])?;
            let delimiter = text.as_bytes()[quote] as char;
            let rest = &text[quote + 1..];
            let module = &rest[..rest.find(delimiter)?];
            if !module.starts_with('.') {
                return None;
            }
            let parent = path.rsplit_once('/').map_or("", |(parent, _)| parent);
            vec![format!("{parent}/{module}")]
        }
        "python" => python_modules(path, text)?,
        "rust" => vec![
            text.strip_prefix("use crate::")?
                .split([';', '{'])
                .next()?
                .trim_end_matches("::")
                .replace("::", "/"),
        ],
        _ => return None,
    };
    for module in &modules {
        let mut parts = Vec::new();
        for part in module.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop()?;
                }
                _ => parts.push(part),
            }
        }
        let normalized = parts.join("/");
        let mut candidates = Vec::new();
        for suffix in [
            "",
            ".ts",
            ".tsx",
            ".js",
            ".jsx",
            ".mjs",
            ".cjs",
            ".py",
            ".rs",
            "/index.ts",
            "/index.tsx",
            "/index.js",
            "/index.jsx",
            "/index.mjs",
            "/index.cjs",
            "/__init__.py",
            "/mod.rs",
        ] {
            let id = format!("file:{normalized}{suffix}");
            // An explicit extension (in the suffix, or already on the module
            // path) may name a file of another supported language
            // (TypeScript importing a plain `.mjs` file).
            let explicit = suffix.starts_with('.')
                || (suffix.is_empty()
                    && normalized.rsplit('.').next().is_some_and(|ext| {
                        matches!(
                            ext,
                            "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "py" | "rs"
                        )
                    }));
            if nodes
                .get(&id)
                .is_some_and(|node| node.language == language || explicit)
            {
                candidates.push(id);
            }
            if language == "rust" {
                let id = format!("file:src/{normalized}{suffix}");
                if nodes.contains_key(&id) {
                    candidates.push(id);
                }
            }
        }
        candidates.sort();
        candidates.dedup();
        if candidates.len() == 1 {
            return candidates.pop();
        }
    }
    None
}

/// Resolve a Python import statement to candidate slash paths. Relative
/// imports resolve against the importing file's package directory; plain
/// `import a.b` resolves the dotted path. Still heuristic: name binding and
/// `sys.path` layout are not modeled.
fn python_modules(path: &str, text: &str) -> Option<Vec<String>> {
    let mut tokens = text.split_whitespace();
    let head = tokens.next()?;
    let (module_token, imported) = if head == "from" {
        let module = tokens.next()?;
        if tokens.next()? != "import" {
            return None;
        }
        let name = tokens
            .next()?
            .trim_matches(|c| c == ',' || c == '(' || c == ')');
        (module, Some(name))
    } else if head == "import" {
        (tokens.next()?.split(',').next()?, None)
    } else {
        return None;
    };
    if module_token.is_empty()
        || !module_token
            .chars()
            .all(|c| c.is_alphanumeric() || c == '_' || c == '.')
    {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    if module_token.starts_with('.') {
        let dots = module_token.chars().take_while(|c| *c == '.').count();
        let stripped = &module_token[dots..];
        let mut dir: Vec<&str> = path.split('/').collect();
        dir.pop(); // importing file name; remaining parts are its package directory
        for _ in 1..dots {
            dir.pop()?;
        }
        parts.extend(dir);
        if !stripped.is_empty() {
            parts.extend(stripped.split('.'));
        }
    } else {
        parts.extend(module_token.split('.'));
    }
    let mut modules = Vec::new();
    if let Some(name) = imported
        && !name.is_empty()
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
        && parts.last() != Some(&name)
    {
        let mut with_name = parts.clone();
        with_name.push(name);
        modules.push(with_name.join("/"));
    }
    if !parts.is_empty() {
        modules.push(parts.join("/"));
    }
    if modules.is_empty() {
        None
    } else {
        Some(modules)
    }
}
