// One-off helper: turns the site's public voice and language lists into bundled data modules.
import fs from "node:fs";
const voicesSrc = fs.readFileSync("reference/voices.ts", "utf8");
const arrText = voicesSrc.slice(voicesSrc.indexOf("["), voicesSrc.indexOf("] as const") + 1);
const voices = new Function("return " + arrText.replace(/]\s*as const\s*$/, "]"))();
const slim = voices.map(v => ({ id: v.id, name: v.name, gender: v.gender, accent: v.accent || "", group: v.group, description: v.description, best_for: v.best_for }));
const langSrc = fs.readFileSync("reference/languages.ts", "utf8");
const langText = langSrc.slice(langSrc.indexOf("= [") + 2, langSrc.lastIndexOf("]") + 1);
const langs = new Function("return " + langText.replace(/]\s*as const\s*$/, "]"))();
const banner = "// Generated from the public SayIt API voice and language lists. Do not edit by hand.\n";
fs.writeFileSync("src/voices.ts", banner + "export interface Voice {\n  id: string;\n  name: string;\n  gender: string;\n  accent: string;\n  group: string;\n  description: string;\n  best_for: string[];\n}\n\nexport const DEFAULT_VOICE = \"poppy\";\n\nexport const VOICES: Voice[] = " + JSON.stringify(slim, null, 2) + ";\n\nexport const VOICE_IDS = VOICES.map((v) => v.id);\n");
fs.writeFileSync("src/languages.ts", banner + "export const LANGUAGES: { code: string; label: string }[] = " + JSON.stringify(langs, null, 2) + ";\n\nexport const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);\n");
console.log(slim.length, langs.length);
