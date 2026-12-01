import test from "node:test";
import assert from "node:assert/strict";
import { retrievalText, selectProposalKnowledge, studyEvidence } from "../lib/proposal-knowledge";

test("knowledge pack selects approved rules and at most two relevant studies, never historical proposals", () => {
  const files = [
    { file: "AGENTS.md", content: "Never invent experience." },
    { file: ".claude/commands/proposal.md", content: "Write a short proposal." },
    { file: "_reference/portfolio/_index.md", content: "| Voice AI / telephony | `case-study-voice.md` | `case-study-phone.md` |\n| Shopify | `case-study-shop.md` | — |" },
    { file: "_reference/portfolio/case-study-voice.md", content: "Voice AI telephony conversations" },
    { file: "_reference/portfolio/case-study-phone.md", content: "Phone voice AI" },
    { file: "_reference/portfolio/case-study-shop.md", content: "Shopify ecommerce" },
    { file: "proposals/old-job/notes.md", content: "Private voice AI proposal" },
    { file: "_initiatives/notes.md", content: "Private voice AI notes" },
  ];
  const pack = selectProposalKnowledge("Voice AI telephony", files);
  assert.equal(pack.files.filter(file => file.includes("case-study")).length, 2);
  assert.ok(pack.files.includes("_reference/portfolio/case-study-voice.md"));
  assert.ok(pack.files.includes("_reference/portfolio/case-study-phone.md"));
  assert.ok(!pack.files.some(file => file.includes("shop.md") || file.includes("proposals/") || file.includes("_initiatives")));
  assert.match(pack.content, /Never invent experience/);
});

test("retrieval excludes routine boilerplate and source metadata from portfolio ranking", () => {
  const brief = "# Kubernetes migration\n## Required Skills\nKubernetes\n## Client Country\nShopify\n## Routine instructions\nRead all React Shopify RAG case studies and write research notes";
  assert.doesNotMatch(retrievalText(brief), /Shopify|research notes/);
  const pack = selectProposalKnowledge(brief, [{ file: "_reference/portfolio/case-study-shop.md", content: "# Shop\nShopify React research" }]);
  assert.equal(pack.evidence.studies.length, 0);
});

test("mandatory automotive proof outranks incidental keywords and URL fields retain exact provenance", () => {
  const pack = selectProposalKnowledge("Automotive dealership Shopify Shopify Shopify checkout", [
    { file: "_reference/portfolio/case-study-autocar-intelligence.md", content: "# AutoCar Intelligence\nAutomotive dashboard" },
    { file: "_reference/portfolio/case-study-checkout-plus.md", content: "# Checkout Plus\n**URL:** checkout.app\nShopify checkout" },
  ]);
  assert.equal(pack.evidence.studies[0].project, "AutoCar Intelligence");
  assert.deepEqual(pack.evidence.studies[1].links, ["https://checkout.app"]);
  assert.ok(pack.evidence.warnings.some(warning => warning.includes("no documented public")));
  assert.deepEqual(studyEvidence({ file: "case-study-private.md", content: "# Private Project\n**Client:** confidential\n**URL:** private.example.org\nVendor https://stripe.com" }).links, []);
  assert.deepEqual(studyEvidence({ file: "case-study-internal.md", content: "# Internal\nVendor https://stripe.com\nAn old Loom script https://loom.com/old" }).links, []);
});

test("unrelated case studies are not sent and knowledge never contains truncated rules", () => {
  assert.deepEqual(selectProposalKnowledge("kubernetes", [{ file: "_reference/portfolio/case-study-shop.md", content: "Shopify ecommerce" }]).files, []);
  const pack = selectProposalKnowledge("hello", [{ file: "AGENTS.md", content: "x".repeat(90_000) }, { file: "_reference/voice-rules.md", content: "Complete rule." }]);
  assert.deepEqual(pack.files, ["_reference/voice-rules.md"]);
  assert.match(pack.content, /Complete rule\./);
  assert.ok(pack.content.length < 80_000);
});
