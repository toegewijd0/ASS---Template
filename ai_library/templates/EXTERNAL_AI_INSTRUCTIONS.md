# External AI Instructions — Generating ASS EQ Studio AI Cards

Output **ONLY valid JSON** matching `ai_library/templates/ai_card_skeleton.json` (a single card object OR an array `[ { ... }, { ... } ]`). Do NOT include commentary or prose outside JSON.

## Required Fields
- `id`: unique slug using only `a-z`, `0-9`, `.`, `_`, `-` (e.g. `my_theme_dark`, `fx_tape_rewind`)
- `name`: short display name (max 80 chars)
- `kind`: ONE of: `theme`, `theme_module`, `transition`, `overlay`, `sfx`, `music`, `audio_preset`, `broll`
- `mood`: array (1–3 items) from: `calm`, `dramatic`, `tense`, `urgent`, `hopeful`, `nostalgic`, `serious`, `energetic`, `neutral`, `reflective`
- `energy`: integer `1` (very calm) to `5` (very intense)
- `role`: array (1–3 items) from: `shell`, `hook`, `cut`, `emphasis`, `quote`, `bridge`, `flashback`, `texture`, `bed`, `accent`, `outro`, `broll`
- `layer`: ONE of: `base`, `frame`, `color`, `texture`, `transition`, `overlay`, `caption`, `intro`, `outro`, `audio`
- `when`: **1 concise rule (max 180 chars / ~18 words)** describing the exact editing moment to use this asset

## Optional Fields (include only when relevant — keeps token cost tiny!)
- `tag`: hashtag for timeline markers (e.g. `#Glitch01`, `#Bokeh`)
- `dur_sec`: typical duration in seconds (`0` to `600`)
- `avoid`: short rule (max 140 chars) on when NOT to use it
- `pairs_with`: array of compatible card `id`s
- `conflicts_with`: array of clashing card `id`s (advisory for the AI Director; never hard-banned)
- `parent_theme`: theme `id` if `kind` is `theme_module`
- `local_media`: repo-relative paths inside `ai_library/media/` so GitHub clones stay self-contained:
  - transitions -> `ai_library/media/transitions/<file>.mp4`
  - overlays -> `ai_library/media/overlays/<file>.mp4|png`
  - sfx -> `ai_library/media/sfx/<file>.wav|mp3`
  - music -> `ai_library/media/music/<file>.mp3|m4a`
  - broll -> `ai_library/media/broll/<file>.mp4`
- `drive_ids`: optional Google Drive fallback file IDs
- `pacing`: **only for `kind: "theme"`** — `{ "cut_every_sec": [min, max], "max_transitions_per_min": n, "min_transition_gap_sec": n, "zoom_on": ["key_claim", "number", "emotion"] }`

## Quality Rule
Be terse and concrete. Never write marketing fluff. If this is a full-frame `theme`, always include `conflicts_with` for visually incompatible shells so the AI Director can make an informed choice (cohesive single theme vs. intentional scene-level contrast like flashbacks or quotes).
