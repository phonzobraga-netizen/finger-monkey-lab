# Manifest Fallback Assets

This folder is a fallback source only.

Primary source is the project root folder:

```text
finger-monkey-lab/meme/
```

If that root folder has no gesture images, Monkers reads this manifest-based folder.

## Rules

- Use only images you have rights to use.
- Keep names descriptive because gesture mapping is inferred from file names.
- Update `manifest.json` to include each file name.

Current gesture keywords:

- `mouth` -> finger in mouth
- `index` -> index finger up
- `middle` -> two middle fingers

Example:

```json
{
  "images": [
    "finger in mouth.jpg",
    "index finger up.jpg",
    "2 middle fingers.jpg"
  ]
}
```
