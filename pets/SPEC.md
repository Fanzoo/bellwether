# Bellwether's own pets: the specification

This is the only brief the pets are drawn from (distribution plan D8). It is written in
words on purpose: no reference image, and no fetched or imported pet, is an input to the
art. Everything in `pets/` is CC0-1.0 (`pets/LICENSE`). `scripts/build-pet.mjs` and the
tests are code, under the repository's MIT licence.

Every pet wears headgear that carries the session colour: the **flight helmet with
goggles** by default, or a hat of its own drawn in the mask tones.

| Id | What it is | Headgear |
|---|---|---|
| `bellwether` | an original sheep; the default (`pets.default` absent means `bellwether`) | flight helmet |
| `brah` | an aviator goose: a Canada goose, a little cheeky | flight helmet |
| `bryan` | a cute 8-bit zombie | flight helmet |
| `bobbin` | a penguin | flight helmet |
| `brrrnie` | a snowman | top hat |
| `beti` | a yeti | flight helmet |
| `barnaby` | a cartoon Krampus, never frightening | flight helmet |
| `boo` | a friendly ghost | flight helmet |
| `bavaria` | a woman in a dirndl | flight helmet |
| `brau` | a man in lederhosen | alpine hat |
| `blitz` | a vintage American football player | leather football helmet |
| `biscuit` | a hockey player | hockey helmet with a short visor |
| `brook` | a brook trout | flight helmet |

All of these are bundled with the app, and their names are reserved: `bellwether pets
import` and the setup window's Import… refuse them. The product stays Bellwether, and
"sheep" and "lamb" stay the general terms; the goose's subagents may be called goslings
where that reads better. One pet draws the whole strip; mixing pets per session is out of
scope.

## The source form

What you edit to change the art. Everything is plain text, so it can be edited by hand,
read in a diff and rebuilt. Per pet:

```
pets/<name>/
  pet.json                the animation table, the behaviour map and the title
  src/palette.json        every colour the pet uses
  src/parts/<part>.txt    reusable pieces (a head, a body, a leg)
  src/frames/<anim>_<nn>.txt   one frame each
  animations.xml          BUILT: never edit it; scripts/build-pet.mjs writes it
```

### palette.json

```json
{ "colours": [ { "char": "2", "hex": "#b300b3", "role": "mask-mid" }, … ] }
```

- `char`: one printable ASCII character, not `.`, `~` or `#` (those mean transparent,
  erase and comment).
- `hex`: `#rrggbb`. Never `#ff00ff`: the sheet has real alpha and no key colour.
- `role`: `mask-dark`, `mask-mid` or `mask-light` (exactly `#730073`, `#b300b3` and
  `#ff7aff`; all three are required), `outline`, or a free lower-case name such as
  `wool`, `face`, `feather`, `beak`, `goggle-lens`, `goggle-frame` or `strap`.
- A colour that isn't a mask tone may not fall in the tinter's window (hue 285–315°,
  saturation ≥ 0.35): it would take the session colour. The build refuses it.

### Grids

A grid is rows of palette characters, all the same length. `.` is transparent. Text
after `#` on a line is a comment, and blank lines are skipped. In parts and overlays, `~`
erases what is below it to transparent.

### Parts

`src/parts/<part>.txt` is a grid of any rectangular size. Parts don't refer to other
parts.

### Frames

`src/frames/<anim>_<nn>.txt` is one 40 × 40 frame, in one of two forms:

1. **A grid**: exactly 40 rows of 40 characters.
2. **A composition**: lines that are layered in order onto an empty tile.

   | Line | Meaning |
   |---|---|
   | `part <part> <x> <y>` | paints `parts/<part>.txt` with its top-left pixel at column `x`, row `y` |
   | `part <part> <x> <y> flip` | the same, mirrored left to right first |
   | `grid <x> <y>` … `end` | an overlay grid, its rows on the lines between |
   | `shift <dx> <dy>` | moves everything painted so far |

   Columns and rows count from 0 at the top left. `.` in a part or overlay leaves what is
   below, and `~` erases it. A pixel painted or shifted outside the tile is an error, not
   clipped, so the feet can't silently leave row 39.

Every frame must resolve to a 40 × 40 grid of palette characters. A frame file that no
animation uses is an error.

A generator script that writes these files is allowed if it is committed and
`build-pet --check` proves its output equals the committed text. The text files are the
source of truth.

### pet.json

```json
{
  "title": "Bellwether sheep",
  "draft": "optional: why the behaviour map doesn't yet name every animation",
  "animations": {
    "walk": { "frames": ["walk_01", "walk_02", "walk_03", "walk_02"], "interval": 140, "x": -2, "repeat": "10", "next": { "walk": 100 } },
    "sleep": { "frames": ["sleep_01", "…"], "interval": [220, 420], "next": { "sleep loop": 100 } }
  },
  "behaviours": { "walk": "walk", "sleep": ["sleep", "sleep loop"], "…": "…" }
}
```

- `animations`, in the order they get ids 1, 2, …: `frames` (frame file names; a name
  may repeat), and optionally `interval` (ms), `x`, `y` and `offsety` (each a number, or
  `[start, end]` interpolated across the run, as desktopPet does), `repeat` (an
  expression, default `"0"`), `repeatfrom` (default 0), and `next` (animation name →
  probability).
- `behaviours`: all 16 behaviour keys, each to an animation name or a list of them.
- `overlays` (optional): frame name → a list of `{ "part": <part>, "x": <int>, "y": <int> }`.
  Each is a small image the strip draws over that frame and **never mirrors**: placed as
  for a pet facing left, it moves to the mirrored position when the pet faces right, but
  the image itself stays the right way round. Use it for marks that must read the same
  both ways, such as letters. The build packs each overlay part into its own extra tile
  after the frames (the file stays plain desktopPet; other players just see unused
  tiles) and pins `{ "<frame index>": [{ tile, x, y, w, h }] }` under the pet's `overlays`
  in `pets.lock.json`. The strip reads them from the pin (`shell/src/player/overlay.mjs`),
  so an imported pet has none. The acceptance checks measure frames as shown, overlays
  included.
- `ground` (optional): what the strip draws under the pet while it grazes or chews:
  `"grass"` (the default), `"snow"` or `"none"`. The build copies it into the pin, and
  config.json's `pets.ground.<name>` overrides it. An imported pet sets it only there.
- `title`: the header title.

### Building

```
node scripts/build-pet.mjs build <name>       sources -> animations.xml and its pin
node scripts/build-pet.mjs build --all
node scripts/build-pet.mjs --check            in npm test and CI: fails if either differs
node scripts/build-pet.mjs review <name> [--out <dir>]   the review sheets (acceptance f)
```

The build resolves every frame, refuses any character not in the palette, any mask role
in another colour and any other colour inside the hue window, packs the sheet 16 tiles
wide, encodes the PNG deterministically (an 8-bit RGBA PNG, one fixed-Huffman deflate
block, no time, gamma or text chunks), writes a desktopPet-format `animations.xml` with the
PNG embedded as base64, and records `{sha256, bytes, animationMap}` under `bundled` in
`pets.lock.json`. A rebuild from the same sources is byte-identical.

## The shared rules (all pets)

- **Animations**, named after Bellwether's behaviours: `walk`, `run`, `graze` and `chew`,
  `sleep` (enter) and `sleep loop`, `alert`, `turn`, `trip`, `sit`, `dizzy`, `arrive`,
  `leave`, `hop`, `lie`. `arrive` and `leave` may reuse walk and run frames; `chew` may
  reuse graze frames.
- **`carried` and `land`**, for the planned drag along the strip (a later milestone; the
  strip doesn't play them yet). `carried`: the pet dangling while held from above, at
  about the helmet or scruff, legs kicking gently, looping, 2–4 frames. `land`: a short
  drop and settle, 2–4 frames, ending in a pose that flows into walk or graze. A pet
  without them (any imported pet) falls back to walk.
- **The alert.** The player plays `turn`, holds its **last frame** and bounces it, so
  `turn` ends on the **front-facing pose**. `alert` is the one-off escalation when an
  alert is confirmed (a roll or a bigger bounce); it ends on a side frame, after which
  `turn` plays again.
- **Indicative sizes:** walk 4 frames, run 4, turn 3; alert 6–10; graze 4–6, sleep 4 and
  a loop of 2–4; trip, hop and dizzy 4–6 each; sit and lie 2–4 each; carried and land 2–4
  each. About 50–60 unique frames per pet.
- **Behaviour map.** Each of the 16 keys maps to the animation of the same name, except
  `sleep`, which maps to `["sleep", "sleep loop"]`. The build copies the map into the pin;
  the strip uses it when config.json has no `pets.animationMap.<name>`.
- **Frames face left.** Walk moves `x` negative; the player mirrors for rightward
  movement.
- **Tile: 40 × 40.** Feet stand on row 39, the tile's bottom row, so the strip's ground
  line holds. Fitting the helmet into 40 rows is a review point, not a reason to change
  the tile.
- **The colour mask is the headgear.** The flight helmet (shell, ear flaps, chin strap),
  or the pet's own hat, is drawn only in the three mask tones: dark `#730073`, mid
  `#b300b3` (the session colour lands there exactly), light `#ff7aff`. Nothing else may
  fall in the tinter's window. Goggles, wool, feathers, face, beak, eyes, legs and feet
  are never mask tones. The headgear shows in every frame of every mapped animation (the
  tests ask for at least 8 mask pixels, 4 of them the mid tone).
- **Contrast with the session colour** (CIEDE2000, for each of the 8 default palette
  colours tinted through the strip's tinter): dark edge colours (the outline, or any
  colour with L* ≤ 35) that touch the helmet are at least 20 from one of the three tinted
  tones; other colours that touch the helmet are at least 20 from the tinted mid tone;
  every other colour is at least 10 from it.
- **Lambs (goslings)** are the same sheet at `lambScale` 0.6: 0.9 screen pixels per art
  pixel on a 1× display, which drops about one row and column in ten. Eyes, goggles and
  outline details are at least 2 pixels where they must survive that.
- **Light and dark wallpapers.** The outline reads on both.

## The sheep (`bellwether`)

Meant to feel like eSheep: the same genre, the same kind of character, the same kinds of
behaviour. "Similar" means genre and feel, not eSheep's frames, poses or pixels: every
frame is drawn fresh from this description.

- A small, round, white or cream **woolly sheep**, drawn side-on in pixel art, with a
  **dark face** and **dark legs**. Cheerful and bouncy.
- It wears a **flight helmet with goggles**. The helmet (shell, ear flaps, chin strap)
  carries the session colour.
- **No horns.** The helmet covers the head, and a second coloured shape would compete
  with it.

As drawn (review round 3, every animation; 53 unique frames): the body is a cream cloud
of wool about 24 × 18 pixels with scalloped curls, lit from the upper left; the head is
about 20 × 18, overlapping the front of the body, so the sheep reads as mostly head and
wool. The helmet is a round leather dome with a two-pixel light rim along the top, the
back, the brow, the ear flap and the chin strap, so even a black session's helmet has a
light contour against the dark face and a dark wallpaper. Steel goggles with pale lenses
are pushed up on the brow, their dark strap round the dome. The face is a dark charcoal
with a two-pixel white eye and a small blush; the legs are short and dark, the far ones
darker. A pale-yellow `star` colour is used only for the dizzy stars.

- **walk** (4): two contact frames with the legs spread, two passing frames with a hoof
  up and the sheep a pixel higher. **arrive** plays the same frames.
- **run** (4): a gallop: stretched out, airborne with every leg tucked, landing,
  gathering. **leave** plays the same frames, faster off the strip.
- **graze** (4): the head goes down to the grass, nibbles and blinks.
- **chew** (3): head up, eyes shut happily, the jaw working.
- **sleep** (4) and **sleep loop** (3): lying down, the head lowering, eyes closing; a
  white "z" with a thin dark outline drifts up while it breathes. The "z" is an overlay
  (`pet.json` `overlays`), so a sheep sleeping facing right still shows a "z", not an "S".
- **turn** (3): side, the head turned to you, then facing you; the alert holds that frame.
- **alert** (8; 5 of its own): facing you, a crouch, a big jump with a "!", a squashed
  landing, then turn's frames backwards to end side on.
- **trip** (5): a hoof catches, nose in the grass with the hind end up, flat out with
  crossed-out eyes, pushing up, a happy blink.
- **sit** (3): settling, then sitting on a round rump with a hind hoof tucked forward
  and the head up, blinking happily.
- **dizzy** (4): swaying, crossed-out eyes, two stars circling the helmet.
- **hop** (4): crouch, spring with the legs stretched, tuck at the top, reach down, land.
- **lie** (3): lying down awake, blinking, now and then turning to look at you.
- **carried** (3): lifted clear of the ground, eyes wide at first, legs dangling and
  kicking, swinging a pixel either way.
- **land** (3; 1 of its own): legs reaching for the ground, the crouch, standing side on.

## The goose (`brah`)

Rewritten 2026-10-19 for the maintainer's decision after review round 1 (distribution
plan, deviation 141): round 1's white goose read as a duck, so the goose is a Canada
goose.

- A **Canada goose**, a little cheeky. It wears the **flight helmet with goggles in
  every frame**.
- **Head and neck:** a **long black neck** and a black head. The goose stands tall, the
  neck rising from the breast in a gentle S: that is what makes it a goose and not a duck.
  The neck is never stretched forward in a honk, and the wings never spread.
- **The white chinstrap:** a bold white patch from the cheek, under the chin, to the
  other cheek. It is the species' signature mark and stays visible below the helmet in
  the side and front views; the helmet's ear flap and chin strap are shrunk or dropped
  where they would hide it. The goggles stay on the dome.
- **Body:** a brown-grey back and wings, with pale edges on the feathers (at pixel scale,
  a lighter edge row on the wing), a paler buff or light-grey breast and belly, and a
  clean line at the base of the neck where the black meets the pale breast.
- **Tail:** black, with **white feathers under the tail** and a white band across the
  rump.
- **Bill, legs and feet are black** (dark grey for shading). The black bill and head are
  dark edge colours under (d) rule 1, as the sheep's dark face is: the helmet's light rim
  keeps them apart from a black session's helmet. The bill doesn't touch the helmet: at
  least a pixel of black head, chinstrap or feather lies between them.
- **Visibly distinct from Untitled Goose Game's goose** (a flat-shaded, unoutlined white
  goose with an orange beak and feet, a honk pose with the neck stretched and wings out,
  and a stolen bell). Ours is a brown-and-black Canada goose with a white chinstrap, not a
  white goose; it wears the helmet and goggles in every frame, has a dark pixel outline,
  carries no bell or other prop, and never uses the outstretched-neck honk as a pose.
- Its mood came from images the maintainer looked at. They are not in this repository and
  were not given to the developer: the only brief is this text, and the Canada goose's
  field marks above were written from general knowledge of the species, not from an
  image.

As drawn (review round 2, every animation; 53 unique frames; approved by the maintainer
2026-10-19): the goose stands about 39 pixels tall. A small black head under the helmet (a
round dome with a light rim, goggles pushed up on its front, and a short ear flap that
stops above the chinstrap); no chin strap, so the white chinstrap shows whole, from the
cheek down under the throat. A long black neck, lit along its front edge, rising from
the breast in a gentle S. A body about 29 × 14: a pale buff breast and belly, the
brown-grey wing with short, staggered pale feather edges, a white band across the rump,
the black tail and white under-tail feathers. Black bill, legs and feet (the far leg a
shade darker). The cheeky tell is the eye: in profile a heavy dark lid over a white eye,
a sidelong, smug look; from the front both eyes glance down to the same side, over the
white chinstrap. A pale-yellow `star` is used only for the dizzy stars; the sleeping "z"
is an overlay, as on the sheep.

- **walk** (4) and **arrive**: contact and passing frames, the goose a pixel higher when
  passing. **run** (4) and **leave**: the neck drawn in and leaning, stretched, airborne,
  landing, gathering.
- **graze** (4): the neck reaching forward and down from the breast, the bill in the
  grass; nibbling and a blink. **chew** (3): head up, eyes shut happily, the bill working.
- **sleep** (4) and **sleep loop** (3): the legs fold, the neck draws in, sitting on the
  grass with the head sunk onto the breast, eyes shut; breathing; a "z" overlay.
- **turn** (3): side, the head turned to you, then facing you; **alert** (8; 5 of its
  own): a crouch with the neck drawn in, a jump with wide eyes and a "!", a squashed
  landing, then turn backwards.
- **trip** (5): a foot catches, the bill in the grass with the tail up, flat on its belly
  with crossed-out eyes and a foot stuck out behind, pushing up, a happy blink.
- **sit** (3): settling, sitting tall with the neck up and a foot peeking in front, a
  blink. **lie** (3): lying with the head low on the breast, awake, blinking, turning to
  look at you.
- **dizzy** (4): swaying, crossed-out eyes, two stars round the helmet. **hop** (4):
  crouch, spring, tuck at the top with eyes shut in glee, reach down, land.
- **carried** (3): lifted by the helmet, the neck drawn in, eyes wide, the feet dangling
  and paddling, swinging a pixel either way. **land** (3; 1 of its own): feet reaching
  down, the crouch, standing side on.

## The zombie (`bryan`)

The maintainer asked for a cute 8-bit zombie named Bryan, wearing the helmet, bundled,
and approved both review rounds (2026-10-28).

- A **cute cartoon zombie**, small and big-headed, in chunky 8-bit pixel art. Goofy, never
  gory: no blood, no exposed bone, no wounds beyond a stitched scar.
- It wears the **flight helmet with goggles in every frame**, drawn as on the sheep (the
  round dome with a light rim, the ear flap, the chin strap), so the session colour sits
  where it does on the other pets.
- **Skin** is a pale, slightly grey green, shaded with greyer greens, never purple (the
  tinter's window): no bruises or rot in purple. A droopy eye in a dark socket, a button
  nose, a crooked mouth with one tooth, a stitched scar on the cheek.
- **Clothes:** a scruffy tan-brown bomber jacket with a cream fur collar and a torn hem,
  grey-blue trousers and scuffed brown shoes.
- **The zombie pose:** arms held straight out in front while standing and walking (sitting,
  they hang limp at his sides, the hands on the ground), a stiff shuffling walk with the
  head lolling.
- **arrive** is rising out of the ground: a hand pokes up through a heap of dirt, then the
  helmet and face, then Bryan to the waist, then standing. **leave** is meant to be the
  reverse, sinking back into a heap of dirt, but the strip drops a leaving pet only once it is
  off the strip, so for now he runs off like the sheep.

Round 1 drew walk, turn, sit and arrive; round 2 the other behaviours: 17 animations, 57
frames. From the front the eyes are bigger (one wide, one droopy) so the face reads at
strip size; the profile keeps the small droopy eye.

## The winter pets (`bobbin`, `brrrnie`, `beti`, `barnaby`)

Four winter pets. Three wear the same flight helmet with goggles as the others, drawn as
on the sheep, so the session colour sits where it does on every pet; `brrrnie` wears a top
hat instead. None carries a religious symbol. All four have every animation.

- **`brrrnie`, a snowman:** three stacked snowballs (the head, a middle and a wide base),
  a tall top hat with a pale blue band, a carrot nose, coal eyes, mouth and buttons, a
  red-and-white striped scarf and twig arms. The hat, apart from its band, is drawn only in
  the three mask tones, so it carries the session colour. No legs: it moves by hopping or
  sliding.
- **`bobbin`, a penguin:** a round navy-backed body with a white breast and face, a short
  orange beak, pink cheeks, flippers, orange webbed feet and a striped scarf.
- **`beti`, a yeti:** a chunky, shaggy white-furred body, a pale blue face, hands and
  feet, a wide mouth with two small teeth. Friendly, never fierce.
- **`barnaby`, a Krampus:** a small, cheeky cartoon imp, never frightening: warm brown
  fur (light enough to read on a dark wallpaper), two curled horns that rise from above
  the helmet, yellow eyes, small fangs, a lolling tongue, a chain with a bell, hooves and
  a thin tail.

`bobbin` as drawn (53 frames):

- **walk** (4) and **arrive**: a waddle, rocking a pixel forward and back on the contact
  frames and rising a pixel when passing, the far foot a shade darker.
- **run** (4) and **leave**: a belly slide, the head up, flippers swept back, the scarf
  streaming, a foot trailing and puffs of snow behind.
- **graze** (4): bending to peck at a small fish on the ice, and a happy blink.
- **chew** (3): head up, eyes shut, the beak working.
- **sleep** (4) and **sleep loop** (3): settling on the belly, then rolled onto its back,
  the beak to the sky, the belly rising a pixel with each breath; a "z" overlay.
- **lie** (3): on the belly, awake, blinking, turning to look at you.
- **turn** (3): side, the head turned to you, then facing you; **alert** (8; 5 of its own):
  wide eyes, a crouch, a jump with flippers up and a "!", a squashed landing, then turn
  backwards.
- **trip** (5): a foot catches, beak first with the tail up, flat with crossed-out eyes,
  pushing up, a happy blink.
- **sit** (3): settling, then sitting back with the sole of a foot stuck out in front,
  and a happy blink.
- **dizzy** (4): swaying, crossed-out eyes, two stars round the helmet. **hop** (4):
  crouch, spring, tuck at the top, reach down.
- **carried** (3): lifted, flippers out, feet dangling and swinging. **land** (3; 1 of its
  own): feet reaching down, the crouch, standing side on.

`brrrnie` as drawn (56 frames):

- **walk** (4): hopping: a squashed landing, springing off, in the air, coming down.
- **run** (4) and **leave**: leaning into a slide, arms swept back, the scarf streaming.
- **graze** (4): bending to pat a snowball that grows, and a proud blink.
- **chew** (3): eyes shut, the coal mouth working.
- **sleep** (7) and **sleep loop** (3): melting into a puddle (drips, a slumping base
  and middle, the arms floating off), the head resting on it; a "z" overlay. **arrive**
  plays the melt backwards, rising from the puddle.
- **lie** (3): resting half melted, blinking, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): wide eyes, a squash, a jump with a "!".
- **trip** (5): the head wobbles, comes off, lands with crossed-out eyes, and is hoisted
  back for a happy blink.
- **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

`beti` as drawn (53 frames):

- **walk** (4) and **arrive**: upright on two long legs, striding with swinging arms.
- **run** (4) and **leave**: a quick upright stride, leaning in, arms pumping, one foot
  always on the ground. The hands never touch the ground.
- **graze** (4): eating a pink snow cone. **chew** (3): eyes shut, chomping.
- **sleep** (4) and **sleep loop** (3): lying down, the head sinking onto a paw, a snore;
  a "z" overlay. **lie** (3): lying awake, blinking, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a leaping roar with both arms up and a "!".
- **trip** (5): pitching onto its nose, stars, pushing up, a happy blink.
- **sit** (3): sitting with a big foot out in front.
- **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

`barnaby` as drawn (53 frames):

- **walk** (4) and **arrive**: a prancing walk on two hooves. **run** (4) and **leave**:
  an upright two-legged run, leaning in, both hooves leaving the ground.
- **graze** (4): munching from a paper cone of roasted chestnuts. **chew** (3): eyes shut, chomping.
- **sleep** (4) and **sleep loop** (3): curled on its belly, the head sinking, the tail
  flicking; a "z" overlay. **lie** (3): lying awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a jump with arms up, the horns swept out,
  and a "!".
- **trip** (5): pitching onto its nose, stars, pushing up, a cheeky blink.
- **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

## The ghost (`boo`)

A friendly cartoon ghost wearing the same flight helmet with goggles as the others, drawn
as on the sheep. A round white face with big dark eyes, pink cheeks and an open smile,
little arms, and a sheet-like body ending in a wavy tail. Never frightening. It floats: in
its standing poses the tail brushes row 39, and it leaves the ground only to hop, pop up,
swoop or be carried.

As drawn (53 frames):

- **walk** (4): floating forward with a gentle bob and a rippling tail.
- **run** (4) and **leave**: a low swoop, the tail streaming out behind.
- **graze** (4): nibbling a piece of candy corn. **chew** (3): eyes shut, chomping.
- **sleep** (4) and **sleep loop** (3): deflating into a low wispy puff, the head resting
  on it; a "z" overlay. **arrive** plays it backwards, rising from the puff.
- **lie** (3): resting on the puff, blinking, turning to look at you. **sit** (3): puffed
  out on the ground.
- **turn** (3) and **alert** (8; 5 of its own): a duck, then popping up to shout boo with
  both arms raised and a "!".
- **trip** (5): the tail snags, a tumble, stars, puffing back up.
- **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

## The Oktoberfest couple (`bavaria`, `brau`)

Cheerful cartoon people. Bavaria wears the same flight helmet with goggles as the others,
drawn as on the sheep; Brau wears an alpine hat instead.

- **`bavaria`:** a woman in a dirndl: a dark blue bodice, a red skirt, a white blouse and
  apron, boots, and two blonde braids with ribbons below the helmet.
- **`brau`:** a man in brown leather lederhosen with a white shirt, knee socks, boots, brown
  hair and a big brown moustache. Instead of the flight helmet and goggles he wears an
  alpine hat with a brim and a brown-and-white cord. The crown and brim are drawn only in
  the three mask tones, so the hat carries the session colour.

`bavaria` as drawn (53 frames):

- **walk** (4): a short stride. **run** (4): a longer, leaning stride, a braid swinging out
  behind.
- **graze** (4): eating a pretzel. **chew** (3): eyes shut, chomping.
- **sleep** (4) and **sleep loop** (3): lying down, the head sinking; a "z" overlay.
  **lie** (3): lying awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a leaping twirl, the skirt flared, and a "!".
- **trip** (5): a boot catches, a pitch forward, stars, pushing up, a happy blink.
- **arrive** plays the walk frames and **leave** the run frames.
- **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

`brau` as drawn (53 frames):

- **walk** (4): a short stride. **run** (4): a longer, leaning stride.
- **graze** (4): drinking from a stein. **chew** (3): eyes shut, chomping.
- **sleep** (4) and **sleep loop** (3): dozing beside a small barrel; a "z" overlay.
  **lie** (3): lying awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a stomping slap-dance and a "!".
- **trip** (5): a boot catches, a pitch forward, stars, pushing up, a happy blink.
- **arrive** plays the walk frames and **leave** the run frames.
- **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

## The football player (`blitz`)

A cheerful cartoon American football player in an old-time uniform: a navy jersey with
white stripes, tan padded pants, striped socks and brown boots, with no team marks. Instead
of the flight helmet, `blitz` wears a vintage leather football helmet with raised seams, a
pale brow band, ear flaps and no face mask or goggles. It is drawn only in the three mask
tones, so it carries the session colour.

As drawn (53 frames):

- **walk** (4) and **arrive**: a short stride. **run** (4) and **leave**: a longer, leaning
  stride with the ball tucked in.
- **graze** (4): tossing the football up and catching it. **chew** (3).
- **sleep** (4) and **sleep loop** (3): lying down with the ball under the chin; a "z"
  overlay. **lie** (3): lying awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a touchdown leap, a spike and a dance, with
  a "!".
- **trip** (5): a dive onto the grass, stars, pushing up, a happy blink.
- **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of its own).

## The hockey player (`biscuit`)

A cheerful cartoon hockey player in a red kit with white stripes and a plain white chest
mark (no team name or logo), dark gloves and skates, a stick and a puck. Instead of the flight helmet, `biscuit` wears a hockey helmet
with a short clear visor and no goggles. The helmet is drawn only in the three mask tones,
so it carries the session colour.

As drawn (53 frames):

- **walk** (4) and **arrive**: skating with the stick on the ice. **run** (4) and
  **leave**: a longer stride, leaning in, pushing the puck.
- **graze** (4): stickhandling the puck. **chew** (3).
- **sleep** (4) and **sleep loop** (3): lying down, the head sinking; a "z" overlay.
  **lie** (3): lying awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a leaping slap shot and a goal
  celebration, with a "!".
- **trip** (5), **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of
  its own).

## The brook trout (`brook`)

A friendly cartoon brook trout wearing the same flight helmet with goggles as the others,
drawn as on the sheep. An olive back with pale wavy marks, red spots ringed in blue, an
orange and cream belly and white-edged fins. It has no legs: side on it props itself on a
fin, and facing you it stands on its tail.

As drawn (53 frames):

- **walk** (4) and **arrive**: flopping hops. **run** (4) and **leave**: leaping out of the
  water in an arc and splashing down.
- **graze** (4): leaping for a mayfly. **chew** (3): chewing, with bubbles.
- **sleep** (4) and **sleep loop** (3): resting in a pool of water; bubbles and a "z"
  overlay. **lie** (3): in the pool, awake, turning to look at you.
- **turn** (3) and **alert** (8; 5 of its own): a great leap with fins up, a splash
  landing and a "!".
- **trip** (5), **sit** (3), **dizzy** (4), **hop** (4), **carried** (3) and **land** (3; 1 of
  its own).
