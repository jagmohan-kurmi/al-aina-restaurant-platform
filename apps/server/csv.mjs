function spreadsheetSafeText(value) {
  const text = String(value ?? "");
  return /^\s*[=+@\-]/.test(text) ? `'${text}` : text;
}

export function csvCell(value, { text = false } = {}) {
  const raw = text ? spreadsheetSafeText(value) : String(value ?? "");
  return `"${raw.replaceAll('"', '""')}"`;
}

export function csvDocument(headers, rows) {
  const lines = [headers, ...rows].map((row) => row.map((cell) => {
    if (cell && typeof cell === "object" && "text" in cell) return csvCell(cell.text, { text: true });
    return csvCell(cell);
  }).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
