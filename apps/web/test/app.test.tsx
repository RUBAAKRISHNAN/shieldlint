import { scan, scoreOf, gradeOf, countBySeverity, listRules, type Finding } from "@shieldlint/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import { EXAMPLE } from "../src/example.js";

// Monaco needs a real browser. This stand-in shows what the page tells the editor to do.
vi.mock("../src/components/MonacoEditor.js", () => ({
  default: (p: {
    value: string;
    label: string;
    readOnly?: boolean;
    findings: Finding[];
    active: Finding | null;
    onChange?: (v: string) => void;
  }) => (
    <textarea
      aria-label={p.label}
      readOnly={p.readOnly}
      value={p.value}
      data-underlined={p.findings.length}
      data-active-line={p.active ? p.active.range.start.line + 1 : ""}
      onChange={(e) => p.onChange?.(e.target.value)}
    />
  ),
}));

type Reply = { status?: number; body: unknown };
let calls: { path: string; body: Record<string, unknown> }[];
let replies: Record<string, (body: Record<string, unknown>) => Reply>;

/** Answer like the real API, using the real scanner. */
function scanReply(code: string): object {
  const findings = scan(code);
  const score = scoreOf(findings);
  return {
    score,
    grade: gradeOf(score),
    counts: countBySeverity(findings),
    incomplete: false,
    hasSecrets: findings.some((f) => f.ruleId === "SL003"),
    findings,
  };
}

beforeEach(() => {
  calls = [];
  replies = {
    "/api/scan": (b) => ({ body: scanReply(String(b.code)) }),
    "/api/reports": () => ({ status: 201, body: { id: "abc123", codeSaved: false } }),
    "/api/rules": () => ({ body: { rules: listRules() } }),
  };
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has no layout
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ path, body });
    const reply = replies[path]?.(body) ?? { status: 404, body: { error: { message: "No" } } };
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(path = "/") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
  return userEvent.setup({ applyAccept: false });
}
const editor = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: /code to scan/i });
const button = (name: RegExp | string) => screen.getByRole("button", { name });

async function scanExample() {
  const user = open();
  await editor();
  await user.click(button("Load an example"));
  await user.click(button("Scan code"));
  await screen.findByText(/out of 100/);
  return user;
}

describe("scanning", () => {
  it("shows the grade, the counts and the findings", async () => {
    await scanExample();
    const expected = scan(EXAMPLE);
    expect(expected.length).toBeGreaterThan(6);
    expect(calls).toEqual([{ path: "/api/scan", body: { code: EXAMPLE, filename: "server.js" } }]);
    expect(screen.getByText(`Score: ${scoreOf(expected)} out of 100`)).toBeTruthy();
    for (const f of expected) expect(screen.getAllByText(f.message).length).toBeGreaterThan(0);
    expect((await editor()).dataset.underlined).toBe(String(expected.length));
  });

  it("opens a finding: highlights its line and shows the explanation and the fix", async () => {
    const user = await scanExample();
    const finding = button(/SL004/);
    await user.click(finding);
    expect(finding.getAttribute("aria-expanded")).toBe("true");
    expect((await editor()).dataset.activeLine).toBe("10");
    expect(screen.getByText(/Why it is dangerous/)).toBeTruthy();
    expect(screen.getByText(/Placeholders \+ a values array/)).toBeTruthy();

    await user.click(button(/SL015/));
    expect(finding.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText('+ app.use(express.json({ limit: "100kb" }));')).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read about rule SL015" })).toBeTruthy();
  });

  it("applies a fix, scans again and says what it did", async () => {
    const user = await scanExample();
    await user.click(button(/SL015/));
    await user.click(button("Apply fix"));

    await screen.findByText(/Fix applied: Add/);
    const { value } = await editor();
    expect(value).toContain('app.use(express.json({ limit: "100kb" }));');
    expect(calls.map((c) => c.body.code)).toEqual([EXAMPLE, value]);
    expect(screen.queryByRole("button", { name: /SL015/ })).toBeNull();
    expect(screen.getByText(`Score: ${scoreOf(scan(value))} out of 100`)).toBeTruthy();
    expect(screen.queryByText(/You changed the code/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Results" }));
  });

  it("lets the user pick the database for an SQL fix", async () => {
    for (const [label, query] of [
      ["PostgreSQL ($1)", "= $1"],
      ["MySQL (?)", "= ?"],
    ] as const) {
      const user = await scanExample();
      await user.click(button(/SL004/));
      expect(screen.queryByRole("button", { name: "Apply fix" })).toBeNull();
      await user.click(button(`Apply for ${label}`));
      await screen.findByText(new RegExp("Fix applied: Use a placeholder"));
      expect((await editor()).value).toContain(query);
      expect(screen.queryByRole("button", { name: /SL004/ })).toBeNull();
      cleanup();
      sessionStorage.clear();
    }
  });

  it("offers no fix for code that has changed since the scan", async () => {
    const user = await scanExample();
    await user.click(button(/SL015/));
    expect(button("Apply fix")).toBeTruthy();
    await user.type(await editor(), "x");
    expect(screen.queryByRole("button", { name: "Apply fix" })).toBeNull();
  });

  it("can apply every fix in the example, one after the other", async () => {
    const user = await scanExample();
    for (let left = 20; left > 0; left--) {
      const [next] = scan((await editor()).value).filter((f) => f.fix);
      if (!next) break;
      const before = calls.length;
      const finding = screen.getAllByRole("button", { name: new RegExp(next.ruleId) })[0]!;
      await user.click(finding);
      await user.click(button("Apply fix"));
      await waitFor(() => expect(calls.length).toBe(before + 1));
      await waitFor(() =>
        expect(screen.getByText(/Fix applied/).textContent).toContain(next.fix!.title),
      );
    }
    expect(scan((await editor()).value).filter((f) => f.fix)).toEqual([]);
  });

  it("says when the results no longer fit the code", async () => {
    const user = await scanExample();
    await user.type(await editor(), "x");
    expect(screen.getByText(/You changed the code/)).toBeTruthy();
    expect((await editor()).dataset.underlined).toBe("0");
  });

  it("keeps the code and the results while reading a rule", async () => {
    const user = await scanExample();
    await user.click(button(/SL004/));
    await user.click(screen.getByRole("link", { name: "Read about rule SL004" }));
    await screen.findByRole("heading", { level: 1, name: "SQL injection" });
    await user.click(screen.getByRole("link", { name: "Scan" }));
    expect((await editor()).value).toBe(EXAMPLE);
    expect(screen.getByText(/out of 100/)).toBeTruthy();
  });

  it("explains every kind of failure", async () => {
    const user = open();
    await editor();
    await user.click(button("Scan code"));
    expect(screen.getByRole("alert").textContent).toBe("Paste some code first.");
    expect(calls).toEqual([]);

    await user.type(await editor(), "eval(a)");
    const cases: [Reply, RegExp][] = [
      [{ status: 429, body: {} }, /Wait a few minutes/],
      [{ status: 500, body: {} }, /server has a problem/],
      [{ status: 422, body: { error: { message: "Too complex" } } }, /^Too complex$/],
      [
        { status: 400, body: { error: { message: "x", issues: [{ message: "Not text" }] } } },
        /^Not text$/,
      ],
    ];
    for (const [reply, text] of cases) {
      replies["/api/scan"] = () => reply;
      await user.click(button("Scan code"));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(text));
    }
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await user.click(button("Scan code"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Can't reach/));
  });

  it("takes an uploaded file, but only JavaScript or TypeScript up to 200 KB", async () => {
    const user = open();
    await editor();
    const input = screen.getByLabelText(/Upload a JavaScript/);
    await user.upload(input, new File(["const a: number = 1;"], "app.ts"));
    await waitFor(async () => expect((await editor()).value).toBe("const a: number = 1;"));
    expect(screen.getByText("app.ts")).toBeTruthy();

    await user.upload(input, new File(["x"], "photo.png"));
    expect(screen.getByRole("alert").textContent).toMatch(/\.js or \.ts/);
    await user.upload(input, new File(["x".repeat(200 * 1024 + 1)], "big.js"));
    expect(screen.getByRole("alert").textContent).toMatch(/larger than 200 KB/);
    expect((await editor()).value).toBe("const a: number = 1;");
  });

  it("ignores an answer for code that has been replaced", async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => (answer = r)));
    const user = open();
    await user.type(await editor(), "eval(a)");
    await user.click(button("Scan code"));
    await user.click(button("Load an example"));
    answer(new Response(JSON.stringify(scanReply("eval(a)"))));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/out of 100/)).toBeNull();
    expect(button("Scan code")).toHaveProperty("disabled", false);
  });
});

describe("sharing", () => {
  const CLEAN = `exports.a = (req, res) => { res.cookie("a", "b"); };`;

  async function scanText(code: string) {
    const user = open();
    await user.click(await editor());
    await user.paste(code);
    await user.click(button("Scan code"));
    await screen.findByText(/out of 100/);
    return user;
  }

  it("leaves the code out unless the box is ticked", async () => {
    const user = await scanText(CLEAN);
    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Save code with report" });
    expect(box.checked).toBe(false);
    await user.click(button("Create link"));
    const link = await screen.findByRole<HTMLInputElement>("textbox", { name: /Link to/ });
    expect(link.value).toBe(`${location.origin}/r/abc123`);
    expect(calls.at(-1)).toEqual({ path: "/api/reports", body: { code: CLEAN, saveCode: false } });
    expect(screen.getByText(/Your code was not saved/)).toBeTruthy();
  });

  it("sends the choice when the box is ticked", async () => {
    replies["/api/reports"] = () => ({ status: 201, body: { id: "abc123", codeSaved: true } });
    const user = await scanText(CLEAN);
    await user.click(screen.getByRole("checkbox"));
    await user.click(button("Create link"));
    await screen.findByText(/Your code is saved with it/);
    expect(calls.at(-1)?.body.saveCode).toBe(true);
  });

  it("can't save code that contains a secret, but can share the report", async () => {
    const user = await scanExample();
    const box = screen.getByRole<HTMLInputElement>("checkbox");
    expect(box.disabled).toBe(true);
    expect(screen.getByText(/contains a secret/)).toBeTruthy();
    await user.click(button("Create link"));
    await screen.findByText(/Link created/);
    expect(calls.at(-1)?.body.saveCode).toBe(false);
  });
});

describe("a shared report", () => {
  const report = (code: string | null) => ({
    ...scanReply(EXAMPLE),
    id: "abc123",
    createdAt: "2026-12-19T10:00:00.000Z",
    codeHash: "0",
    code,
  });

  it("shows the findings without the code", async () => {
    replies["/api/reports/abc123"] = () => ({ body: report(null) });
    const user = open("/r/abc123");
    await screen.findByRole("heading", { level: 1, name: "Security report" });
    expect(screen.getByText(/code was not saved/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(button(/SL004/));
    expect(screen.getByText(/Why it is dangerous/)).toBeTruthy();
  });

  it("shows saved code, read-only, with the open finding's line highlighted", async () => {
    replies["/api/reports/abc123"] = () => ({ body: report(EXAMPLE) });
    const user = open("/r/abc123");
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Scanned code/ });
    expect(box.value).toBe(EXAMPLE);
    expect(box.readOnly).toBe(true);
    await user.click(button(/SL008/));
    expect(box.dataset.activeLine).toBe("17");
    await user.click(button(/SL015/));
    expect(screen.getByText("Fix for your code")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply fix" })).toBeNull();
  });

  it("says so when the report doesn't exist or can't be loaded", async () => {
    open("/r/nope");
    await screen.findByRole("heading", { name: /doesn’t exist/ });
    cleanup();
    replies["/api/reports/down"] = () => ({ status: 503, body: {} });
    open("/r/down");
    await screen.findByRole("heading", { name: /could not be loaded/ });
  });
});

describe("rule pages", () => {
  it("lists all rules and opens one", async () => {
    const user = open("/rules");
    const list = await screen.findAllByRole("listitem");
    expect(list.filter((li) => within(li).queryByText(/^SL\d{3}$/))).toHaveLength(15);
    await user.click(screen.getByRole("link", { name: "SQL injection" }));
    await screen.findByRole("heading", { level: 1, name: "SQL injection" });
    expect(document.title).toBe("SL004: SQL injection | ShieldLint");
    expect(screen.getByText(/shieldlint-disable-next-line SL004/)).toBeTruthy();
    expect(document.activeElement?.id).toBe("main");
  });

  it("works for the address the extension links to, and for an unknown rule", async () => {
    open("/rules/sl014");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByText("SL014", { exact: false, selector: "p" })).toBeTruthy();
    cleanup();
    open("/rules/SL999");
    await screen.findByRole("heading", { name: /no page here/ });
  });

  it("gives every rule a title", () => {
    for (const r of listRules()) expect(r.explanation, r.id).toMatch(/^### \S.*\n/);
  });
});

it("switches between light and dark and remembers it", async () => {
  document.documentElement.dataset.theme = "light";
  const user = open("/rules");
  await user.click(button("Dark mode"));
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(localStorage.getItem("theme")).toBe("dark");
  await user.click(button("Light mode"));
  expect(document.documentElement.dataset.theme).toBe("light");
});
