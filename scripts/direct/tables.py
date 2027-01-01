"""Read only named tables and documented fields. Reject changed headers or units."""
from html.parser import HTMLParser
import re

from .common import rate


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def one(rows):
    item, = rows
    return item


def dollars(cell):
    cell = cell.replace(r"\$", "$").strip()
    match = re.fullmatch(r"\$\s*([0-9.]+)", cell)
    require(match, "expected a USD price")
    return rate(match[1])


def markdown(text, *headers):
    """Find the first matching header and read its contiguous Markdown table."""
    def cells(line):
        return [s.strip().strip("`") for s in re.split(r"(?<!\\)\|", line.strip().strip("|"))]

    lines = text.splitlines()
    for i, line in enumerate(lines[:-1]):
        if (line.startswith("|") and cells(line)[:len(headers)] == list(headers)
                and re.fullmatch(r"[| :\-]+", lines[i + 1])):
            rows = []
            for line in lines[i + 2:]:
                if not line.startswith("|"):
                    break
                rows.append(cells(line))
            if rows:
                return rows
    raise ValueError("missing " + " / ".join(headers) + " table")


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.tables = []
        self.parts = []
        self.links = {}
        self.skip = False
        self.anchor = self.cell = None
        self.feed(text)
        self.close()
        self.text = self.content(0)

    def content(self, start):
        return " ".join(" ".join(self.parts[start:]).split())

    def handle_starttag(self, tag, attrs):
        # Some tables omit the optional closing tags between HTML cells.
        if tag in ("th", "td", "tr", "thead", "tbody"):
            self.end_cell()
        if tag in ("script", "style"):
            self.skip = True
        elif tag == "table":
            self.tables.append([])
        elif tag == "tr":
            self.tables[-1].append([])
        elif tag in ("td", "th"):
            self.cell = len(self.parts)
        elif tag == "a":
            self.anchor = (dict(attrs).get("href", ""), len(self.parts))

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip = False
        elif tag in ("td", "th", "tr", "table"):
            self.end_cell()
        elif tag == "a" and self.anchor:
            url, start = self.anchor
            if url and (url not in self.links or self.content(start)):
                self.links[url] = self.content(start)
            self.anchor = None

    def handle_data(self, data):
        if not self.skip and data.strip():
            self.parts.append(data.strip())

    def end_cell(self):
        if self.cell is not None:
            self.tables[-1][-1].append(self.content(self.cell))
            self.cell = None

    def table(self, *headers):
        return one(t[1:] for t in self.tables if t and t[0] == list(headers))
