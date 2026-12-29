//! Turns the web app's design tokens (apps/web/src/ui/tokens.css) into Rust, so both apps draw
//! from one list. Every custom property that is a colour becomes a field of `Colors`, and every
//! `--shadow-*` a list of shadows. A token changed on the web changes here with the next build;
//! one removed there stops this compiling, wherever it was used.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::Path;

/// A theme is the selectors that apply to it, least specific first.
const THEMES: &[(&str, &[&str])] = &[
    ("light", &[":root"]),
    ("dark", &[":root", ":root[data-theme=\"dark\"]"]),
    ("amoled", &[":root", ":root[data-theme=\"dark\"]", ":root[data-theme=\"amoled\"]"]),
    ("christmas", &[":root", ":root[data-theme=\"dark\"]", ":root[data-skin=\"christmas\"]"]),
];

type Vars = BTreeMap<String, String>;

fn main() {
    let root = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let tokens = Path::new(&root).join("../../../web/src/ui/tokens.css");
    println!("cargo:rerun-if-changed={}", tokens.display());
    println!("cargo:rerun-if-changed=build.rs");
    let css = std::fs::read_to_string(&tokens).expect("apps/web/src/ui/tokens.css");
    let rules = rules(&strip_comments(&css));

    let themes: Vec<(&str, Vars)> = THEMES
        .iter()
        .map(|(name, applies)| {
            let mut vars = Vars::new();
            // Source order, as the cascade has it for selectors of equal weight.
            for (selectors, body) in &rules {
                if selectors.iter().any(|s| applies.contains(&s.as_str())) {
                    vars.extend(body.clone());
                }
            }
            (*name, vars)
        })
        .collect();

    let light = &themes[0].1;
    let colors: Vec<&String> =
        light.keys().filter(|name| color(&resolve(&light[*name], light)).is_some()).collect();
    let shadows: Vec<&String> = light
        .keys()
        .filter(|name| name.starts_with("shadow-") && !shadow(&light[*name], light).is_empty())
        .collect();
    assert!(colors.len() > 100, "tokens.css no longer reads as expected");

    let mut out = String::from("#[derive(Clone, Debug)]\npub struct Colors {\n");
    for name in &colors {
        writeln!(out, "    pub {}: Hsla,", field(name)).unwrap();
    }
    for name in &shadows {
        writeln!(out, "    pub {}: Vec<BoxShadow>,", field(name)).unwrap();
    }
    out.push_str("}\n\nimpl Colors {\n");
    for (theme, vars) in &themes {
        writeln!(out, "    pub fn {theme}() -> Self {{\n        Self {{").unwrap();
        for name in &colors {
            let value = resolve(&vars[*name], vars);
            let value = color(&value).unwrap_or_else(|| panic!("--{name} in {theme}: {value}"));
            writeln!(out, "            {}: {},", field(name), literal(value)).unwrap();
        }
        for name in &shadows {
            let list: Vec<String> = shadow(&vars[*name], vars)
                .into_iter()
                .map(|(c, [x, y, blur, spread], inset)| {
                    format!(
                        "BoxShadow {{ color: {}, offset: point(px({x:?}), px({y:?})), blur_radius: px({blur:?}), spread_radius: px({spread:?}), inset: {inset} }}",
                        literal(c)
                    )
                })
                .collect();
            writeln!(out, "            {}: vec![{}],", field(name), list.join(", ")).unwrap();
        }
        out.push_str("        }\n    }\n\n");
    }
    out.push_str(
        "    /// The colour behind a token's CSS name, for names that come from data.\n    pub fn named(&self, name: &str) -> Option<Hsla> {\n        Some(match name {\n",
    );
    for name in &colors {
        writeln!(out, "            {name:?} => self.{},", field(name)).unwrap();
    }
    out.push_str("            _ => return None,\n        })\n    }\n}\n");
    let dir = std::env::var("OUT_DIR").unwrap();
    std::fs::write(Path::new(&dir).join("tokens.rs"), out).unwrap();
}

fn field(name: &str) -> String {
    name.replace('-', "_")
}

fn strip_comments(css: &str) -> String {
    let mut out = String::new();
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        rest = rest[start..].split_once("*/").map_or("", |(_, after)| after);
    }
    out + rest
}

/// Every top-level rule's selectors and custom properties. What is inside `@media` and the like
/// is for screens and settings this app handles itself.
fn rules(css: &str) -> Vec<(Vec<String>, Vars)> {
    let mut out = Vec::new();
    let mut rest = css;
    while let Some(open) = rest.find('{') {
        let head = rest[..open].trim();
        let mut depth = 0;
        let close = rest[open..]
            .char_indices()
            .find_map(|(i, c)| {
                depth += match c {
                    '{' => 1,
                    '}' => -1,
                    _ => 0,
                };
                (depth == 0).then_some(open + i)
            })
            .expect("unbalanced braces");
        if !head.starts_with('@') {
            let vars = rest[open + 1..close]
                .split(';')
                .filter_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
                    Some((name.trim().strip_prefix("--")?.to_string(), value))
                })
                .collect();
            let selectors =
                head.split(',').map(|s| s.split_whitespace().collect::<Vec<_>>().join(" "));
            out.push((selectors.collect(), vars));
        }
        rest = &rest[close + 1..];
    }
    out
}

fn resolve(value: &str, vars: &Vars) -> String {
    let mut value = value.to_string();
    for _ in 0..8 {
        let Some(start) = value.find("var(--") else {
            break;
        };
        let Some(len) = value[start..].find(')') else {
            break;
        };
        let name = value[start + 6..start + len].split(',').next().unwrap().trim();
        let Some(target) = vars.get(name) else {
            break;
        };
        value = format!("{}{target}{}", &value[..start], &value[start + len + 1..]);
    }
    value
}

fn color(value: &str) -> Option<[f32; 4]> {
    let value = value.trim();
    if value == "transparent" {
        return Some([0.0; 4]);
    }
    if let Some(hex) = value.strip_prefix('#') {
        let digits: Vec<u32> = hex.chars().map(|c| c.to_digit(16)).collect::<Option<_>>()?;
        let pair = |i: usize| (digits[i * 2] * 16 + digits[i * 2 + 1]) as f32 / 255.0;
        return match digits.len() {
            3 => {
                let one = |i: usize| (digits[i] * 17) as f32 / 255.0;
                Some([one(0), one(1), one(2), 1.0])
            }
            6 => Some([pair(0), pair(1), pair(2), 1.0]),
            8 => Some([pair(0), pair(1), pair(2), pair(3)]),
            _ => None,
        };
    }
    let inner = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<f32> =
        inner.split(',').map(|part| part.trim().parse().ok()).collect::<Option<_>>()?;
    match parts[..] {
        [r, g, b] => Some([r / 255.0, g / 255.0, b / 255.0, 1.0]),
        [r, g, b, a] => Some([r / 255.0, g / 255.0, b / 255.0, a]),
        _ => None,
    }
}

type Shadow = ([f32; 4], [f32; 4], bool);

/// `<colour> x y blur? spread? inset?`, comma separated. The colour comes first in this file.
fn shadow(value: &str, vars: &Vars) -> Vec<Shadow> {
    let value = resolve(value, vars);
    let mut depth = 0;
    let layers = value.split(|c| {
        depth += match c {
            '(' => 1,
            ')' => -1,
            _ => 0,
        };
        c == ',' && depth == 0
    });
    layers
        .filter_map(|layer| {
            let layer = layer.trim();
            let end = match layer.find(')') {
                Some(end) if layer.starts_with("rgb") => end + 1,
                _ => layer.find(' ')?,
            };
            let paint = color(&layer[..end])?;
            let (mut lengths, mut count, mut inset) = ([0.0; 4], 0, false);
            for word in layer[end..].split_whitespace() {
                if word == "inset" {
                    inset = true;
                } else {
                    *lengths.get_mut(count)? = word.trim_end_matches("px").parse().ok()?;
                    count += 1;
                }
            }
            (count >= 2).then_some((paint, lengths, inset))
        })
        .collect()
}

fn literal([r, g, b, a]: [f32; 4]) -> String {
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let l = (max + min) / 2.0;
    let d = max - min;
    let (h, s) = if d == 0.0 {
        (0.0, 0.0)
    } else {
        let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
        let h = if max == r {
            (g - b) / d + if g < b { 6.0 } else { 0.0 }
        } else if max == g {
            (b - r) / d + 2.0
        } else {
            (r - g) / d + 4.0
        };
        (h / 6.0, s)
    };
    format!("Hsla {{ h: {h:?}, s: {s:?}, l: {l:?}, a: {a:?} }}")
}
