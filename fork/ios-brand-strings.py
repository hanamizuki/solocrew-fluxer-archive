#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Puts SoloCrew in place of Fluxer in the iOS app's system-facing text.

iOS reads the permission prompts, Siri and Shortcuts text, the screen
sharing notice and the names the share sheet and the broadcast picker show
straight from Info.plist and the String Catalogs, so unlike the in-app text
there is no place to swap the name at run time. Run this after taking upstream
app changes; it only touches values, never the keys the Swift code looks up.
With --check it changes nothing and fails if anything is left to do
(fork/ios-ota.sh runs that before building). Either way it fails when English or
Chinese text names a community that crew_strings doesn't cover yet.
"""
import json
import re
import sys
from pathlib import Path

runner = Path(__file__).resolve().parent.parent / "flutter_client/ios/Runner"
check = sys.argv[1:] == ["--check"]
pending = []
unreviewed = []
# English and Chinese call the space a crew (Chinese also says server for its list and members);
# the Community Guidelines keep their name.
community = re.compile(
    r"\bcommunit(?:y|ies)\b(?![ -](?:guidelines|team)\b)"
    r"|(?:社群|社区|社區)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))"
    r"|伺服器(?=側邊欄|成員)|服务器(?=边栏)",
    re.IGNORECASE,
)

crew_strings = {
    "Community": {
        "en": "Crew", "zh-Hans": "团队", "zh-Hant": "團隊",
    },
    "Which community?": {
        "en": "Which crew?", "zh-Hans": "哪个团队？", "zh-Hant": "哪個團隊？",
    },
    "Join a Fluxer voice channel after naming the community and channel.": {
        "en": "Join a SoloCrew voice channel after naming the crew and channel.",
        "zh-Hans": "说出团队和频道名称后，加入 SoloCrew 语音频道。",
        "zh-Hant": "說出團隊和頻道名稱後，加入 SoloCrew 語音頻道。",
    },
}


def rebrand(text, where):
    if "Fluxer" in text:
        pending.append(where)
    return text.replace("Fluxer", "SoloCrew")


def strings(node):
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "value" and isinstance(value, str):
                yield value
            else:
                yield from strings(value)


def values(node, where):
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "value" and isinstance(value, str):
                node[key] = rebrand(value, where)
            else:
                values(value, where)


def usage_description(match):
    where = f"{plist.name} {match.group(2)}"
    if community.search(match.group(3)):
        unreviewed.append(where)
    return match.group(1) + rebrand(match.group(3), where)


plist = runner / "Info.plist"
text = re.sub(
    r"(<key>(NS\w+UsageDescription)</key>\s*<string>)([^<]*)",
    usage_description,
    plist.read_text(encoding="utf-8"),
)
if not check:
    plist.write_text(text, encoding="utf-8")

# The extensions' catalogs localize their display names, which win over the project file's.
catalogs = [runner / "InfoPlist.xcstrings", runner / "Localizable.xcstrings"]
catalogs += [runner.parent / name / "InfoPlist.xcstrings" for name in ("ShareExtension", "BroadcastExtension")]
for catalog in catalogs:
    data = json.loads(catalog.read_text(encoding="utf-8"))
    for key, entry in data["strings"].items():
        # A key Xcode has just extracted has no localizations yet; its English is the key itself.
        locs = entry.get("localizations", {})
        values(locs, f"{catalog.parent.name}/{catalog.name} {key}")
        if key in crew_strings:
            for locale, entry_text in crew_strings[key].items():
                unit = {"stringUnit": {"state": "translated", "value": entry_text}}
                for variant in [locale, *(tag for tag in locs if tag.startswith(locale + "-"))]:
                    if locs.get(variant) != unit:
                        pending.append(f"{catalog.name} {key} ({variant})")
                        locs[variant] = unit
            entry["localizations"] = dict(sorted(locs.items()))
        else:
            texts = [key, *(text for tag, loc in locs.items() if tag.startswith(("en", "zh")) for text in strings(loc))]
            if any(community.search(text) for text in texts):
                unreviewed.append(f"{catalog.name} {key}")
        # A key that is its own English text has no "en" entry; English needs one too.
        if "Fluxer" in key and "en" not in locs:
            locs["en"] = {"stringUnit": {"state": "translated", "value": rebrand(key, f"{catalog.name} {key} (en)")}}
            entry["localizations"] = dict(sorted(locs.items()))
    if not check:
        # Xcode's own formatting, so the diff shows only the changed values.
        catalog.write_text(
            json.dumps(data, ensure_ascii=False, indent=2, separators=(",", " : ")) + "\n",
            encoding="utf-8",
        )

if unreviewed:
    print("iOS text names a community; add its key to crew_strings in fork/ios-brand-strings.py, or reword Info.plist:", *sorted(unreviewed), sep="\n  ", file=sys.stderr)
    sys.exit(1)
if check and pending:
    print("iOS branding needs an update; run fork/ios-brand-strings.py:", *sorted(set(pending)), sep="\n  ", file=sys.stderr)
    sys.exit(1)
print(f"{len(pending)} values rebranded" if not check else "iOS branding is up to date")
