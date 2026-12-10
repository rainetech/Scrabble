# Tessera

Two 3D table games for two to four players, on one site. Spin and zoom the board, drag tiles or cards, and play against colleagues in real time from any browser.

- Tessera: a word tile game on a 15 x 15 board.
- Quintet: a card and chip game on a 10 x 10 board. Play a card, put a chip on a matching space, and make lines of five. See [Quintet](#quintet) below.

Pick the game in the lobby before you click Create game. Both games share the PIN, the tables list, the Firebase database and the anti-peeking screen.

## Tessera

- 15 x 15 board with its own premium square layout, 100 tiles, 7 tile racks, 40 point bonus for using all seven
- Live score preview while you place tiles
- Word check against the ENABLE word list (about 173,000 words) plus a few newer words, with three modes: Friendly, Strict, Off
- Tap any played word in the move log to see its definition
- The board blanks out when your pointer leaves the window or you switch tabs, and everyone can see how often each player stepped away during their own turn
- PIN gate (default `5555`)
- Works on desktop and phones (tap a tile, then tap a square)

## How it is hosted

- **GitHub Pages** serves the game itself (plain HTML, CSS and JavaScript, no build step).
- **Firebase Realtime Database** stores the games and pushes every move to the other players instantly. GitHub Pages on its own cannot share a game between two computers, which is why Firebase is needed. The free Spark plan is far more than enough.

Until Firebase is set up, the game runs in "this device only" mode, which is handy for trying it out or passing a laptop around.

## Setup

### 1. Create the Firebase database (about 5 minutes)

1. Go to <https://console.firebase.google.com> and click **Create a project**. Any name works, for example `tessera`. You can switch Google Analytics off.
2. In the left menu open **Build > Realtime Database** and click **Create Database**. Pick the location closest to you and start in **locked mode**.
3. Open the **Rules** tab, replace everything with the contents of [`database.rules.json`](database.rules.json) and click **Publish**.
4. Click the gear icon > **Project settings**. Under **Your apps** click the web icon (`</>`), give it a nickname and click **Register app**. You do not need Firebase Hosting.
5. Firebase shows a `firebaseConfig` block. Copy the `authDomain`, `databaseURL`, `projectId` and `appId` values into the matching lines of [`js/config.js`](js/config.js). Only change the values: do not paste Firebase's whole snippet over the file, because its `import` line does not work on a plain web page and the game needs the file's `export` lines. If `databaseURL` is missing, copy it from the top of the Realtime Database page (it looks like `https://your-project-default-rtdb.europe-west1.firebasedatabase.app`).
6. Commit and push the change.

Leave out `apiKey`. The game only uses the Realtime Database, which does not need it, and GitHub's secret scanning flags Google API keys committed to a repository.

### 2. Turn on GitHub Pages

1. Make sure the code is on the branch you want to publish (for example merge it into `main`).
2. In the repository go to **Settings > Pages**.
3. Under **Build and deployment** choose **Deploy from a branch**, pick the branch and the `/ (root)` folder, then **Save**.
4. After a minute the game is live at `https://<your-user>.github.io/<repo>/`, for this repo `https://rainetech.github.io/Scrabble/`.

### 3. Play

1. Open the site, enter the PIN and your name.
2. Pick Tessera or Quintet. For Tessera, choose the word check mode. Click **Create game**.
3. Click **Copy invite link** and send it to your colleague (with the PIN). They open it, enter the PIN and their name, and click **Join this table**.
4. The host clicks **Start game**. Seat order is drawn at random.

Games are saved, so you can close the tab and come back later. The tables list shows whose turn it is.

## Tessera controls

| Action | Mouse | Touch |
| --- | --- | --- |
| Place a tile | Drag it from the rack to a square | Tap the tile, then tap a square |
| Take a tile back | Drag it to the rack, or click it | Tap it |
| Rotate and tilt the board | Drag an empty area | One finger drag |
| Slide the board | Right drag | Two finger drag |
| Zoom | Scroll wheel | Pinch |
| Play / recall / shuffle | Enter / Esc / Space | Buttons |

The buttons in the top right reset the view, switch to a top down view, turn the board a quarter turn, open the move log and open the menu (help, sound, end game).

## Tessera rules in brief

- The first word must cover the centre star. Every later word must connect to tiles already on the board, in one row or one column with no gaps.
- You score every new word you make, including words formed across. Coloured squares multiply letter or word scores, but only on the turn a tile is placed on them.
- Blank tiles can be any letter and score nothing. Blanks show their letter in coral.
- Using all seven tiles in one turn earns 40 extra points.
- You can swap any number of tiles instead of playing (if the bag has enough), or pass.
- The game ends when someone uses their last tile with the bag empty, or when every player has passed or swapped twice in a row. Tiles left on a rack are taken off that player's score, and a player who went out gains them. Any player can also end the game from the menu.

Word check modes:

- **Friendly**: an invalid word bounces back and you can try again.
- **Strict**: an invalid word costs you the turn.
- **Off**: anything goes, players decide.

## Quintet

A game of cards and chips, in the same spirit as other connect-five card games, with its own board, cards and rules details.

- The 10 x 10 board shows every card except the jacks twice, plus four free corners. The first set spirals clockwise in from the top left corner, each suit running from ace up to king, so neighbouring spaces hold neighbouring cards. The second set winds back out from the centre counting down, which keeps the two spaces for any card far enough apart that they never sit in the same line of five. Two 52 card decks are shuffled together.
- The board stands upright like a playing card, and every space is a real card face. Your hand is a classic pack too: the jacks of hearts and spades are drawn in profile with one eye, and the jacks of clubs and diamonds face you.
- It sits on a felt table with the deck, the discard pile and a stack of chips for each side. These go beside the board on a wide screen and above it on a tall one.
- Chips are thrown from your stack onto the board and land with a bounce; removed chips fly back. Played cards land on the discard pile, new cards are dealt off the deck and turn over as they arrive, and a finished line lights up with sparks.
- On your turn, play a card from your hand and put a chip on one of the two matching spaces. You then draw a card.
- Jack of clubs or diamonds: wild. Put a chip on any open space.
- Jack of hearts or spades: remove one opposing chip, as long as it is not part of a finished line.
- Make a line of five in a row: across, down or diagonally. The corners count for everyone.
- Two players, or four players in two pairs, need two lines to win. A second line may share one chip with the first. Three players each play alone and need one line.
- Hands: 7 cards for two players, 6 for three or four.
- If both spaces for a card are taken, it is a dead card. You can trade it for a new one once per turn, then still play.
- If you cannot play at all, you can pass. If every player passes in a row, or someone ends the game from the menu, the side with the most lines wins, and equal lines are a draw.

Controls:

| Action | Mouse | Touch |
| --- | --- | --- |
| Pick a card | Click it (its spaces glow) | Tap it |
| Choose a space | Click a glowing space, or drag the card onto it | Tap a glowing space |
| Confirm / change your mind | Enter or Place chip / Esc or Cancel | Place chip / Cancel |
| Shortcut | Click a space and the matching card is picked for you | Tap a space |

The board, view and menu buttons work as in Tessera. Playing on one device, a "Show my cards" screen hides each hand until the next player is ready.

## Changing the PIN

The PIN is stored as a SHA-256 hash in `js/config.js`. To use a different PIN, open the browser console on the site and run (replacing `1234`):

```js
crypto.subtle.digest('SHA-256', new TextEncoder().encode('tessera:1234')).then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
```

Paste the result into `PIN_HASH`.

## About the PIN and the anti-peeking screen

Both are there to keep a friendly game friendly, not to stop a determined cheat:

- The PIN is checked in the browser. This repository is public, so anyone who reads the code could get past a 4 digit PIN. Do not store anything sensitive in the game.
- The blackout catches the pointer leaving the window, switching tabs or apps, and the window losing focus. It cannot see a phone on the desk.

## Project layout

```
index.html            Page structure
css/style.css         Styling
js/app.js             Screens, turns, dialogs, blackout, sounds
js/games.js           The list of games and which rules engine each table uses
js/scene.js           Tessera 3D board, tiles, rack, camera and drag and drop (three.js)
js/rules.js           Tessera board layout, tile bag, move checking and scoring
js/quintet/rules.js   Quintet board layout, deck, moves, lines and winning
js/quintet/scene.js   Quintet 3D table, board, chips, piles, card hand, effects and camera
js/quintet/cards.js   Quintet playing cards (faces, court figures, backs), drawn in code
js/quintet/look.js    Quintet colours, suit shapes and card names
js/quintet/ui.js      Quintet screen: turns, actions, move log, results
js/store.js           Firebase sync, plus the on-device fallback
js/dictionary.js      Word list loading and definitions lookup
js/config.js          Firebase settings and PIN hash
words/enable.txt      ENABLE word list (public domain)
words/extra.txt       Newer words added on top (qi, za, email, app, ...)
vendor/three.min.js   three.js r187 with OrbitControls, RoundedBoxGeometry, RoomEnvironment
fonts/                Fraunces and DM Sans (SIL Open Font License)
database.rules.json   Firebase security rules
tests/                Rules engine tests for both games
```

To add words, put them one per line in `words/extra.txt`.

## Running locally

Any static file server works, for example:

```bash
python3 -m http.server 8080
```

Then open <http://localhost:8080>. Add `?tab` to the address to give each browser tab its own player, which lets you try online play against yourself once Firebase is set up. Add `?local` to skip Firebase and play pass-and-play on one device; nothing is written to the shared database in that mode.

Run the rules tests for both games with:

```bash
node --test tests/*.test.mjs
```

Definitions come from the free [Free Dictionary API](https://dictionaryapi.dev/).
