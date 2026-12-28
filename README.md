# Limb Lab

**Play it: https://medin-n.github.io/limb-lab/** (desktop browser, keyboard and mouse)

A fast first-person wave shooter, alone or in co-op with up to three friends, in an open desert arena with rooftops, catwalks,
sniper towers and jump pads. Human raiders come through the gates with knives,
bats and pistols: punks, metal rockers, bikers, clowns and more. Blood sprays where you shoot them, wounded ones limp,
hop or crawl, and downed ones fall as ragdolls.

## Run

Open `index.html` in a desktop browser. There is no build step and nothing to
install.

If the mouse will not lock when the page is opened straight from disk, serve
the folder instead:

    npx serve .
    # or
    python -m http.server 8000

three.js r128 and PeerJS are included in `vendor/`, so playing alone works offline. The two
fonts load from Google Fonts when you are online and fall back to system fonts
otherwise.

## Play

Every wave is bigger, and the first ones each bring something new. Raiders start
slow and weak and reach full speed in wave 6.

| Wave | New enemies | New weapon |
| --- | --- | --- |
| 1 | Raiders | Pistol, rifle and hammer |
| 2 | Brutes: slow, a lot of health, slam the ground or throw rocks. The glowing core on their back takes triple damage | Shotgun and harpoon gun |
| 3 | Gunners and frost raiders | Sniper and machine gun |
| 4 | Armoured raiders | Rocket launcher and saw launcher |
| 5, 10, ... | A boss: the Giant, a huge brute | Crossbow, flamethrower and shrink ray (wave 5) |
| 6, 11, ... | A boss: the Magician, who teleports | Pulse rifle and lightning gun (wave 6) |
| 7 | The fight moves to the second map, the Frost Yard | |

The Magician vanishes every few seconds, sooner when you hurt him, and steps out of a cloud of
violet smoke a few metres on. The smoke rises there first, so watch for it. From a distance he throws fans
of cards, up close he strikes with his wand.

A new weapon appears in a beam of light when the wave before it is cleared, and
waits until you pick it up. Headshots and quick chains of kills score more, and a
voice calls out double, triple, quadruple and monster kills. The best score
playing alone is kept in the browser.

**Ctrl+A twice** on the main menu starts the waves alone with every weapon unlocked; those
games don't count for the best score.

**Practice** has every weapon, no waves, and you take no damage.

### Co-op

1. One player presses **Host a game**, then **Copy**, and sends that link to the others. The code is already in it.
2. The others open the link and press **Join game**. Typing the 5-letter code works too. Joining halfway through works too.
3. The host presses **Start**.

Waves grow with the number of players. When you go down, a friend can stand next to
you for 2.5 seconds to revive you, and clearing the wave brings everyone back. The game
ends when all of you are down. Slow motion becomes Rush, which makes you faster
instead. Everyone picks up their own weapons, supplies and upgrades, and bullets don't
hurt friends (barrels do).

The game runs directly between the browsers, with the host in charge, so the
match ends if the host leaves. The free PeerJS service only introduces the
players to each other. Some strict company or school networks block direct connections.

| Control | Action |
| --- | --- |
| W A S D | Run |
| Space | Jump; hold it to keep hopping without losing speed |
| Shift | Long jump the way you are moving; steadies the scope while zoomed |
| Left click | Fire |
| Hold right click | Zoom in (sniper and crossbow use a scope; Shift steadies it). The pulse rifle fires a big frost ball instead |
| 1 to 9, 0 or wheel | Pistol, rifle, shotgun, sniper, rocket launcher, crossbow, pulse rifle, machine gun, saw launcher, flamethrower |
| 6, 7 or 8 pressed again | Harpoon gun, shrink ray, lightning gun |
| F | Hammer, and back to the gun you had |
| Q | Throw a grenade |
| R | Reload; press again in the orange zone for a perfect reload |
| E | Shockwave (6 second cooldown in Waves) |
| T | Slow motion; in Waves it uses focus, which kills refill. In co-op: Rush |
| 1 2 3 after a wave | Pick an upgrade |
| C | Other map (practice, and waves with every weapon) |
| N | Restart |
| B, M, H | Skeleton view, sound, hide the key list |
| L | Switch between the ink look and plain graphics |
| K, G, V, X | Practice only: stand still, add a person, auto-respawn, fight the Magician |

Movement follows Half-Life: you keep your speed in the air, and strafing while you
turn adds to it. Blue pads throw you onto the roofs, the centre deck and the
towers, and the arrow on the ground shows which way. Raiders use the stairs,
crates and pads too. Medkits and ammo boxes come back 18 seconds after you take
them, and the big medkit on top of the centre deck lifts you past full health.

Each weapon has its own crosshair. The rocket launcher has none, only its red
laser dot.

A perfect reload finishes at once and loads a hot magazine (+40% damage).
Missing the zone jams the gun briefly. Red barrels explode, set each other off
and come back each wave; they hurt you too. Upgrades last until you die.

Rockets fly to the red dot under your crosshair for as long as you hold the
launcher. Crossbow bolts drop with distance and ricochet off walls at shallow
angles. Big frost balls bounce around, freeze whoever they touch and end in a cold
blast that freezes everyone near it, your hands included.
Grenades bounce, and shooting one sets it off early. Blasts push you too, so
rocket jumps work. Rockets, bolts, frost balls and grenades are limited in
Waves: each wave gives some back, and so do the ammo boxes raiders drop.

Every weapon has an effect of its own, and they combine:

| Weapon | Effect |
| --- | --- |
| Pistol | A headshot ricochets to the nearest head in sight, up to three times |
| Rifle | Holding fire heats the barrel; once it glows, bullets set raiders alight, and fire spreads |
| Shotgun | Throws people into walls for extra damage; in the air, or aimed at your feet, it pushes you, once per jump |
| Sniper | Leaves a vapour trail and staggers raiders the bullet only just misses |
| Rocket launcher | Leaves burning ground, which burns you too but thaws you |
| Crossbow | Lightning jumps from the bolt to three people nearby and stuns them |
| Machine gun | The barrels need a moment to spin up; aiming keeps them turning. The stream of bullets holds raiders back, but you run slower |
| Saw launcher | The blade flies flat, takes off arms (aim high) or legs (aim low), bounces off walls and can be picked up again. It hardly hurts the rest of the body |
| Flamethrower | Short reach; sets everyone in front of it alight |
| Pulse rifle | Frost slows a raider, then freezes them solid. Frozen raiders take triple damage and shatter |
| Hammer | Never runs out. Knocks people flying and swats rocks, frost balls and grenades away. Swung in the air it slams the ground and throws everyone near you up |
| Harpoon gun | Reels raiders in to your feet. Stuck in a wall, a roof or a giant, it pulls you there instead; Space lets go |
| Shrink ray | Makes raiders tiny, weak and slow for a few seconds. Run over them to squash them. Giants only shrink a little |
| Lightning gun | A short beam that jumps on to four more people nearby |

From wave 3 some gunners wear pale blue and throw frost balls you can dodge. One in
the hands makes you fire and reload slower, one in the legs makes you run slower.
Both thaw in about four seconds.

Raiders come in ten styles with ten faces each, and in seven builds. Fat ones waddle and take more
hits, small ones sprint and take fewer, tall ones stride. A deadly headshot usually takes the head off,
and sometimes knocks the hat off too, which rolls away over the floor.

Every weapon also takes limbs off in its own way:

| Weapon | What happens to the limb |
| --- | --- |
| Pistol | Dangles from the stump, then drops |
| Rifle | Breaks into pieces at the joints |
| Shotgun | The part that was hit bursts into chunks |
| Sniper | Flies off whole along the line of the bullet |
| Rocket launcher, barrels | Whole limbs blown off, burnt and trailing fire |
| Crossbow | Carried away and pinned to the wall; a kill pins the body |
| Machine gun | Chewed off in pieces that spin away in a spray of blood |
| Saw launcher | Sliced clean off, often two at once |
| Flamethrower | Burnt to ash, with no bleeding |
| Pulse rifle | Freezes, snaps off and melts, with no bleeding |
| Hammer | Smashed to pulp |
| Harpoon gun | Dangles from the stump, then drops |
| Lightning gun | Fried off, still twitching |
| Grenade | Shrapnel shreds forearms and shins |

The pistol and rifle disable a limb first and need another hit or two to take it
off. A sniper bullet passes through up to four people.

## Look

The game is drawn like a painted caricature at sunset: ink lines around everything, visible brush
strokes, teal shade against amber light, and strong colour kept for blood, fire, ice and the jump pads. L switches it off. If the frame rate
stays under 42, the game lowers its resolution in steps. Browsers without WebGL 2
get the plain graphics.

## Files

| File | What it holds |
| --- | --- |
| `index.html` | Markup: canvas, main menu, HUD, scope, game-over card |
| `style.css` | All styles |
| `src/main.js` | The whole game, one plain script (no modules, no bundler) |
| `vendor/three.min.js` | three.js r128, MIT licence (`vendor/three-LICENSE.txt`) |
| `vendor/peerjs.min.js` | PeerJS 1.5.4, MIT licence (`vendor/peerjs-LICENSE.txt`) |

## Map of `src/main.js`

The file is in this order, each part under a comment header:

1. Settings and helpers
2. Renderer, scenes, cameras
3. The arena: sky, floor, walls, `solid`, `both` (mirrors a box to the other half),
   `stairs`, `PADS`, `DOORS`, then pathfinding (`NAV`, `flows`)
4. Clothing, skin and body shapes (`GEO`), then measurements and constants:
   `D`, `HP`, `POSE0`
5. `class Bot`
   - constructor builds the jointed figure, its clothes and its weapon
   - `gait()` picks walk, limp, shuffle, hop or crawl from leg state
   - `update()` holds the gait animations, the wound reaction and the attacks
   - `route()` follows the path to the player, `rise()` handles height and pads
   - `apply()` writes the pose and puts the feet on the floor
   - `shoot()`, `onHit()`, `cripple()`, `sever()`, `die()`
6. Physics: `createBody`, `stepBody`, `syncBody`, `impulse`, `detach`
7. Effects: wounds, sparks, casings, bullet marks, blood mist, drops and
   stains, tracers
8. How limbs come off (`CUTS`, `tear`), chunks and smoke, skeleton view, sound,
   weapons and `fire()`
9. Spawning, explosions and `BARRELS`, flying shots and grenades (`SHOT`,
   `STOCK`), upgrades (`PERKS`), the wave game (`G`, `updateGame`, `onKill`, `hurt`), player
   movement, input and HUD
10. Frame loop (`tick`), the ink look (`ink`), dust, `watchSpeed`, `render`
11. Co-op: what guests and the host may send (`GUEST_SAYS`, `HOST_SAYS`), `Puppet`
    (a raider on a guest's screen), `updateNet`, joining and the lobby; then `boot`

## Things to tune

- `HP`: hit points per body part. `HEAD_MULT` is the headshot multiplier.
- `planWave`: wave size and the mix of raider types. `waveSpeed`, `waveTough`: how fast and
  strong they are. `updateGame`: spawn pace.
- `ARRIVES`: which wave brings which weapon. `CALLS`: what the voice says after how many kills.
- `WEAPONS`: damage, push (`J`), flinch (`fl`), pellets, hip and zoomed spread,
  zoom (`fov`), magazine, reload time, `pierce`, `shake`, and `gib` (severs a limb at once).
- `STYLES`, `outfit`, `Bot.dress`, `Bot.faceOf`: who raiders are and what they wear. `BUILDS`: height, width,
  speed and health of each body. `Bot.strut`: how each of them walks.
- `Bot.trick`, `spot`, `vanish`: how often and how far the Magician teleports, and his cards.
- `CUTS`: how each weapon's `cut` removes a limb: push, spin, blood, chunks.
- `SHOT`: speed and look of rockets, bolts and frost balls.
- `STOCK`: scarce ammo at the start, the maximum, and what waves and boxes add.
- `chill` in `WEAPONS`: share of a freeze per hit. `HOT`: barrel heat needed for fire.
  `Bot.chill`, `freeze` and `ignite` hold the raiders' side, `chillPlayer` yours.
- `final` inside `ink`: line strength, corner shading, glow, colours and dots, one block
  each. `SUN`: where the sunlight comes from. `RIM`: the edge light on people.
- `SWEET`, `HOT_DMG`: the timed-reload zone and its damage bonus.
- `PERKS`: name, text and maximum level; the effects read `lvl(name)`.
- `explode`: reach, damage and damage to the player.
- `TEAR`: how much extra damage the pistol and rifle need to tear a limb off.
- `freeze`, `lastKill`, `shake`: the kill freeze, final-kill slow motion and
  screen shake.
- `Bot.update`: speeds are set per gait (`v = ...`): walk 1.35, run 4.6,
  limp 0.82, and so on. The reaction length is `R.dur` in `Bot.cripple`.
- `RUN`, `JUMP`, `TOP`: running speed, jump speed and the speed limit.
- `PADS`, `SUPPLY`, `BARRELS`: where pads, pickups and barrels are. Pathfinding is
  worked out from the boxes when the page loads.
- Physics: `SUB` is the time step, friction is the `0.9` in `stepBody`,
  floor bounce is the `0.12` in `collidePt`, and the stick solver runs 6 passes.
- Limits: `trimBodies` keeps 7 ragdolls and 30 loose limbs; `NSPLAT` is the
  number of blood stains kept.

## Notes

- Units are metres. +Y is up. A human faces +Z in its own frame and its left
  side is +X.
- Ragdolls are points joined by fixed-length sticks (Verlet integration), so
  there is no physics library.
- Body parts are drawn as merged meshes (`batch`); the original small meshes stay
  as undrawn hit shapes on layer `LAY_HIT`. Blood splats and gibs are instanced
  (`copies`, `sync`).
- If the browser won't capture the mouse, the cursor's height sets the pitch and
  its side edges keep turning (`freeAim`). Each click tries to capture it again.
- For scripted tests, set `window.__LAB_TEST = true` before `main.js` runs.
  The draw loop stays stopped and `window.__lab` exposes `tick`, `render`,
  `aimAt`, `fireNow`, `spawnAt` and the live `bots` and `bodies` arrays.
- The `claude.hot` lines at the end of `main.js` only matter when the page is
  hosted as a Claude artifact. They do nothing locally.
