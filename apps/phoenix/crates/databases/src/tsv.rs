//! Cells on the clipboard, as spreadsheets put them there: tabs between, a line for each row, and
//! quotes round anything with a tab or a line break in it.

pub fn read(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n").replace('\r', "\n");
    let text = text.strip_suffix('\n').unwrap_or(&text);
    if text.is_empty() {
        return Vec::new();
    }
    let mut rows = vec![Vec::new()];
    let mut rest = text;
    loop {
        let (cell, after) = quoted(rest).unwrap_or_else(|| {
            let end = rest.find(['\t', '\n']).unwrap_or(rest.len());
            (rest[..end].to_string(), &rest[end..])
        });
        if let Some(row) = rows.last_mut() {
            row.push(cell);
        }
        match after.chars().next() {
            Some('\n') => rows.push(Vec::new()),
            Some(_) => {}
            None => return rows,
        }
        rest = &after[1..];
    }
}

/// A cell in quotes and what follows it, or `None` when the quote is only part of the words.
fn quoted(text: &str) -> Option<(String, &str)> {
    let inside = text.strip_prefix('"')?;
    let mut cell = String::new();
    let mut letters = inside.char_indices().peekable();
    while let Some((at, letter)) = letters.next() {
        if letter != '"' {
            cell.push(letter);
            continue;
        }
        if letters.next_if(|(_, next)| *next == '"').is_some() {
            cell.push('"');
            continue;
        }
        let after = &inside[at + 1..];
        return (after.is_empty() || after.starts_with(['\t', '\n'])).then_some((cell, after));
    }
    None
}

pub fn write(rows: &[Vec<String>]) -> String {
    let cell = |text: &String| {
        if text.contains(['\t', '\n', '\r', '"']) {
            format!("\"{}\"", text.replace('"', "\"\""))
        } else {
            text.clone()
        }
    };
    let row = |cells: &Vec<String>| cells.iter().map(cell).collect::<Vec<_>>().join("\t");
    rows.iter().map(row).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_a_spreadsheet_copies() {
        assert_eq!(read("a\tb\r\nc\t\r\n"), [["a", "b"], ["c", ""]]);
        assert_eq!(read("\"two\nlines\"\t\"say \"\"hi\"\"\""), [["two\nlines", "say \"hi\""]]);
        assert_eq!(read("\"quoted\" word\tb"), [["\"quoted\" word", "b"]]);
        assert!(read("").is_empty());
    }

    #[test]
    fn what_is_written_reads_back() {
        let cells = vec![vec!["a\tb".to_string(), "\"".into()], vec![String::new(), "x\ny".into()]];
        assert_eq!(read(&write(&cells)), cells);
    }
}
