# Research Chat — landing page

A one-screen landing page for the research chat: an ASCII background — a procedural gradient field
rendered as text by a WebGL fragment shader — a CRT look, and an intro where a crew of multiplayer
cursors builds the page live.

This is an adaptation of [uwu.cat](https://github.com/CtrlcvsNya/uwu.cat) by Ctrlcvs; the engine is
theirs, the brand, copy, logo story and background field are ours. See [Credits and licence](#credits-and-licence).

## What the intro does

The same crew of cursors stays for the whole sequence:

1. Black screen, grey mark in the middle, cursors fly in and circle it while a prompt cycles
   through languages asking you to click. The click also unlocks audio.
2. A cursor drags the mark under a line of text; the crew types the line word by word, then one of
   them presses Play.
3. The page collapses the sentence to its initials — **RESEARCH** — one cursor taps the title and a
   footnote marker pops out of the corner, then the title flies into a card.
4. The crew rebuilds the card and a switched-off CRT (glass, scanlines pasted down in waves), presses
   Play, and leaves as the TV switches on and the gradient field sweeps in from the centre.

Esc or the ✕ skips to the finished page. Without WebGL, or if the swarm script can't load, you get a
plain animated intro over a static gradient.

## The sentence spells the title

`src/app/page.tsx`:

```ts
const sentence = "Read Every Source, Evaluate All Research, Check Honestly.";
```

The title is the first letter of every word, so the words must be chosen so their initials spell the
wordmark, and short enough that the line still fits on one row on a phone (it is scaled down to fit,
down to an 8px floor). Changing the sentence changes the logo, the card title and the metadata title
position in one place.

## Rebranding

| What | Where |
| --- | --- |
| Sentence, tagline, links, copyright, footer credit | `src/app/page.tsx` (top of file, and the card at the bottom) |
| Chat URL behind `Open chat` | Resolved at runtime from `/chat.json`, written by `npm run chat`; `NEXT_PUBLIC_CHAT_URL` pins it at build time (falls back to `/chat`). It navigates in the same tab, because webviews inside terminals block `target="_blank"`. |

## Opening the research chat

The workspace server prints a URL whose path carries a fresh token on every start, so the page reads
it from `public/chat.json` instead of hardcoding it:

```bash
npm run chat     # starts web/market-desk/research/local-workspace-server.mjs on :3050 (or $RESEARCH_WORKSPACE_PORT)
npm run dev      # the landing page picks the URL up from /chat.json
```

`npm run chat` parses the `Research workspace: http://…` line, writes `public/chat.json`
(gitignored), and keeps the server in the foreground. Without it the button falls back to `/chat`.
For a deployment, pin the public URL instead: `NEXT_PUBLIC_CHAT_URL=https://… npm run build`.
| Page title / description | `src/app/layout.tsx` |
| Accent (lime) | `--accent` in `src/app/globals.css`, the `accent` default in `src/app/components/AsciiField.tsx`, `LOGO_SWARM` in `page.tsx`, and `src/app/icon.svg` |
| Mark | `LOGO_POINTS` in `page.tsx` (shared by the SVG logo and the mark the cursors drag) and `src/app/icon.svg` |

The mark is an eight-point star, which doubles as a footnote asterisk — that is why the tap at the
end of step 3 pops a superscript instead of a cat noise.

## Pointer and ripples

`AsciiField` evaluates the field per character cell; the pointer and the clicks add to it, all in
the fragment shader.

- **Pointer.** It does two things: it swirls the field (samples are rotated around the pointer by up
  to ~1.1 rad, plus a small outward push) and it raises the luminance in a gaussian falloff, so the
  ink thickens under the cursor. No circle, no rim — a hard edge around a luminance change draws an
  iso-line in ASCII, which is what makes a "lens" look like a sticker. Radius springs from 150px to
  ~210px with pointer speed; the position trails the pointer by ~50 ms.
- **Ripples.** A click drops a real wave: `sin(distance - front)` times an envelope that decays with
  distance and time, so several concentric rings follow the front outward. The wave is *signed*: the
  crests brighten (and take the accent, with extra RGB dispersion), the troughs darken. The same
  wave pushes the sample coordinates, so the texture refracts. Up to 8 live, 3.2 s each, slowing as
  they expand.

All of it is in the `FRAG` string of `src/app/components/AsciiField.tsx`; `uMouse` is
`(x, y, radius, strength)` in device pixels and `uRipples` is `(x, y, birth time)` per click.

## Background field

No video, no texture: `field(uv)` is the whole background, so it never loops and there is nothing to
download.

- **Domain-warped fbm**: three octaves of value noise, with one noise field used to distort the next,
  twice. That is what makes the texture flow and curl instead of sitting still as blobs.
- The field is normalised to screen *width* (`vec2(1.0, 1.0 / uAspect)`), so a phone shows the same
  number of swirls across as a desktop instead of one giant bright band.
- `0.16 + 0.82 * smoothstep(0.34, 0.76, f)` sets the floor and the contrast: the floor gives the
  empty areas their faint speckle, the smoothstep keeps most of the frame dark so the card reads.
- A 4×4 Bayer dither is added to the luminance before it is quantised to a glyph, so gradients break
  into a stable checker texture instead of banding into stripes of one character.
- The colour is a cool tint (`vec3(0.60, 0.74, 1.0)`) so the lime accent reads as accent.

The transition into it is the CRT power-on: a horizontal slit opens from the middle (`front =
uReveal * 1.5 - |y - 0.5| * 2.4`) over 2.4 s, with a thin accent edge that settles into normal cells
as it passes. There is deliberately no white flash and no screen shake — the field itself is the
transition.

## Intro music

The intro track is loaded from `/audio/all-caps.mp3`. It is **not** in this repository (the recording
is copyrighted), so the page starts silently until you drop your own file at
`public/audio/all-caps.mp3`. It starts on the logo click — the same gesture that unlocks audio — and
fades out when a cursor presses Play. `MUSIC_SRC` and `MUSIC_VOLUME` sit at the top of
`src/app/page.tsx`.

## Development

```bash
npm install
npm run dev        # http://localhost:3000
```

| Path | What |
| --- | --- |
| `src/app/page.tsx` | Page & intro choreography |
| `src/app/components/AsciiField.tsx` | WebGL ASCII / CRT renderer — the gradient field lives here |
| `public/swarm-cursors.js` | Swarm cursor engine + the scripted "session mode" the intro drives |
| `.github/workflows/deploy.yml` | CI: build on PRs, deploy on `main` |

## Deployment

Every push to `main` is built by GitHub Actions and deployed to Cloudflare Workers. Add a repository
secret `CLOUDFLARE_API_TOKEN` (an API token from the **Edit Cloudflare Workers** template), set
`account_id` in `wrangler.jsonc`, and add your domain to `routes`. Manual deploy: `npm run deploy`.

It is a pure static export served as Worker assets — there is no Worker script any more, because
nothing streams video that would need HTTP Range support.

## Credits and licence

- Design, shader, and choreography: [uwu.cat](https://github.com/CtrlcvsNya/uwu.cat) by Ctrlcvs,
  [CC BY-SA 4.0](LICENSE). This repository is a derivative work and stays under the same licence;
  the page credits the original in its footer.
- `public/swarm-cursors.js` is adapted from the [Swarm Rebuild](https://califa.github.io/swarm-site/)
  effect by Joel Califa; it has no published licence and is used with the original credit kept.
  It is **not** covered by CC BY-SA.
- The original site's kitten clip was a Pixabay re-encode and is **not** used here; the background is
  computed in the shader, so this repository contains no footage at all.
- Geist and Geist Mono (`src/fonts/`, bundled) are © Vercel, [SIL OFL 1.1](src/fonts/OFL.txt).
