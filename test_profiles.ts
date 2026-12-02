/**
 * The number profile corpus (rhoella#32): the audited goldens and
 * SPEC §6 sweep properties, executed through the Rust core via napi —
 * byte-identical to the ruby and rs suites.
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderNumber, renderNumberDelta, setProfilesDataDir } from "./src/number_profiles.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
setProfilesDataDir(path.join(ROOT, "fixtures", "profiles"));

let checks = 0;
const eq = (label: string, got: string, want: string) => {
  assert.strictEqual(got, want, `${label}: got ${JSON.stringify(got)}`);
  checks += 1;
};

// ISO/IEC flavor
eq("iso", renderNumber("60007.12345", { profile: "iso-80000-1" }), "60 007,123 45");
eq("iso hang", renderNumber("2345.6789", { profile: "iso-80000-1" }), "2 345,678 9");
eq("iso lead0", renderNumber("-0.234", { profile: "iso-80000-1" }), "-0,234");
// BIPM
eq("bipm fold", renderNumber("1999.1999", { profile: "si-brochure" }), "1999.1999");
eq("bipm big", renderNumber("1234567.7654321", { profile: "si-brochure" }), "1234 567.765 4321");
eq("bipm en", renderNumber("60007.12345", { profile: "si-brochure", lang: "en" }), "60 007.123 45");
eq("bipm fr", renderNumber("60007.12345", { profile: "si-brochure", lang: "fr" }), "60 007,123 45");
// ITU
eq("itu", renderNumber("1234567890", { profile: "itu" }), "1'234'567'890");
// option trio
eq("sig6", renderNumber("32232.232", { profile: "plain", format: "lab/sig6" }), "32232.2");
eq("frac6", renderNumber("32232.232", { profile: "plain", format: "lab/frac6" }), "32232.232000");
eq("tot8", renderNumber("32232.2", { profile: "plain", format: "lab/tot8" }), "32232.200");
// ties
eq("away", renderNumber("1.005", { profile: "plain", format: "lab/frac2" }), "1.01");
eq("away 2.5", renderNumber("2.5", { profile: "plain", format: "lab/frac0-away" }), "3");
eq("even 2.5", renderNumber("2.5", { profile: "plain", format: "lab/frac0-even" }), "2");
// ISO 2533 e-family
eq("iso-5", renderNumber("32232.232", { profile: "iso-2533", format: "iso-5" }), "3,2232 +4");
eq("iso-6", renderNumber("32232.232", { profile: "iso-2533", format: "iso-6" }), "3,22322 +4");
eq("tight", renderNumber("32232.232", { profile: "iso-2533", format: "lab/iso-5-tight" }), "3,2232E+4");
// flip
eq("flip stays", renderNumber("32232.232", { profile: "iso-80000-1", format: "lab/flipE" }), "32 232,232");
eq("flip fires", renderNumber("3223223.2", { profile: "iso-80000-1", format: "lab/flipE" }), "3,2232232E6");
eq("flip strict", renderNumber("1000000", { profile: "iso-80000-1", format: "lab/flipE" }), "1 000 000");
// pinned notation shapes
eq("sci", renderNumber("32232.232", { profile: "plain", format: "lab/sci" }), "3.2232232 × 10^4");
eq("eng", renderNumber("32232.232", { profile: "plain", format: "lab/eng" }), "32.232232 × 10^3");
eq("eng small", renderNumber("0.00032", { profile: "plain", format: "lab/eng" }), "320 × 10^-6");
eq("exp0", renderNumber("5", { profile: "plain", format: "lab/sciPlus" }), "5 × 10^0");
eq("zero e", renderNumber("0", { profile: "plain", format: "lab/eDef" }), "0E0");
// carry
eq("carry e", renderNumber("999999", { profile: "plain", format: "lab/carryE" }), "1.0000E6");
eq("carry basic", renderNumber("999999", { profile: "plain", format: "lab/tot5" }), "1000000");
// radix
eq("hex", renderNumber("255", { profile: "plain", format: "lab/hex" }), "0xff");
eq("hexU", renderNumber("255", { profile: "plain", format: "lab/hexU" }), "0xFF");
eq("hexN", renderNumber("255", { profile: "plain", format: "lab/hexN" }), "ff");
eq("hex frac", renderNumber("1.5", { profile: "plain", format: "lab/hex" }), "0x1.8");
eq("hex group", renderNumber("65535", { profile: "iso-80000-1", format: "lab/hex" }), "0xf fff");
eq("postfix", renderNumber("255", { profile: "plain", format: "lab/hexH" }), "ffh");

// sweep: hanging shapes + determinism + radix bounds
for (const digits of ["123456", "1234567", "12345678"]) {
  const iso = renderNumber(digits, { profile: "plain", format: "lab/grpIso" });
  const fold = renderNumber(digits, { profile: "plain", format: "lab/grpFold" });
  const isoFirst = iso.split(",")[0].split(" ")[0];
  assert.ok(
    isoFirst.length === digits.length % 3 || isoFirst.length === 3,
    `isolate shape wrong in ${iso}`,
  );
  for (const g of fold.split(",")[0].split(" ")) {
    assert.notStrictEqual(g.length, 1, `fold singleton in ${fold}`);
  }
  assert.strictEqual(fold.replace(/ /g, ""), digits);
  checks += 1;
}
for (const v of ["0", "-0", "0.5", "-0.5", "+0.5", "1000", "-1000", "+1000"]) {
  assert.strictEqual(
    renderNumber(v, { profile: "iso-80000-1" }),
    renderNumber(v, { profile: "iso-80000-1" }),
  );
  checks += 1;
}
for (const [v, want] of [["255", "0xff"], ["256", "0x100"], ["15", "0xf"], ["16", "0x10"]]) {
  eq(`radix ${v}`, renderNumber(v, { profile: "plain", format: "lab/hex" }), want);
}

// loud failures
assert.throws(() => renderNumber("1", { profile: "xx" }), /ProfileError/);
assert.throws(() => renderNumber("1", { format: "lab/xx" }), /ProfileError/);
assert.throws(() => renderNumber("1", { lang: "xx" }), /ProfileError/);
checks += 3;

// the inline format delta (plurimath#652): does exactly what the
// equivalent named format does — byte-identical to the Ruby/Rust goldens
eq("delta grouping off",
   renderNumberDelta("60007.12345", { profile: "iso-80000-1", delta: { grouping: null } }),
   "60007,12345");
eq("delta decimal+threes",
   renderNumberDelta("60007.12345", { profile: "plain", delta: { decimal: ",", grouping: { integer: { separator: " ", size: 3 } } } }),
   "60 007,12345");
eq("delta precision",
   renderNumberDelta("9.80616", { profile: "plain", delta: { precision: { policy: "fractional", count: 2 } } }),
   "9.81");
checks += 3;

console.log(`rhoella typescript native profiles: ${checks} checks green (Rust core)`);
