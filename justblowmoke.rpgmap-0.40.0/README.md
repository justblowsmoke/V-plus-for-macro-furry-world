# RPG 3D 0.40.0 - by Justblowmoke

Your world in 3D: the place your party is in, built from the world's locations, areas and paths, with everyone at true size.
It loads as soon as you open it; no turn has to be played first. (It replaces RPG Map and keeps its id and its saves.)

**It can:** read the save; change the save (to switch the world's sprite trigger back off, and to keep each character's Combat
State under the module's own key); add map events to the end of your typed actions (it never replaces your words); show a card in
the side panel; keep files for this save; put words in the action box (never sends them); open a window.

Needs WebGL2: graphics acceleration must be on in the browser.

## Controls
WASD or arrows: walk, forward is where you look. Drag, or Q and E: turn. Wheel: zoom. **F**: follow, your eyes, from above.
**Tab**: watch the next person. Click a person, or **T**: what you can do with them. **X**: take the exit, stairs or vent you stand
on. **R**: read a map sign, or climb a hair. **G**: back to the scene. **Shift** (micro and small): speed up time, **[** and **]** change
how much. **P**: phone. **Enter**: head to this area. *Shadows* and *Sharp* off make it faster.

## What it does
- **Rooms fit everyone in them.** Every indoor place is built at least as big as the biggest person the story puts in it, ceiling,
  doors and furniture included. In the apartment complex someone too big for a wing stands in the wing for their size.
- **People do what the story says.** Lying, sleeping, sitting, swimming, walking to something. Someone in bed lies in a bed of
  their size: one of the room's, or one brought in if none fits. They stay there until the story says they get up.
  The card shows where the story was read from. **L**, or *Lie down*, puts you to bed yourself; click someone else and choose
  *Show lying in bed*. That changes the view, not the story.
- **Within a step** of someone: Talk, Tease, Taunt, and for someone much smaller Crouch over, Pick up, Sit on, Step on.
- **Climbing.** Only on someone enormously bigger than you: a Medium on a Colossus and any gap at least that big. They are a real
  3D body, with their own face, ears, hands, feet, tail and clothes. A Medium is like a cat on them, a Small like a mouse, micros
  like micros. Wheel out until you see all of them; Shift crosses a part quickly when you are tiny.
  Walk anywhere on it, also down the sides and underneath: the skin under your feet is always down. The parts run into each other,
  so no X is needed, only for a pocket and to climb down (on a foot or a hand). Their eyes follow you. Closed for anyone whose
  entry shows they are under 18.
- **Steps.** Someone at least 20 times bigger who walks onto someone smaller steps on them; it is added to your next action, and
  the world's Combat State rules decide what it does. **Stomping: off** turns this off, and Sit on and Step on too.
- **Micro cities** and camps can be entered; cruise ships boarded; rifts used. Hidden micro life, background people, the phone,
  Combat State, travel and test mode are here too.
- **Pictures.** Add your own picture of a character in the phone's Pictures app to climb on them as they look in it.

## World settings
In the trait: `"mode"`: `"auto"` or `"trigger"`; `"stepRatio"`: how many times bigger counts as much bigger (20); `"climbRatio"`: how many times bigger someone
must be to be climbed (50000: Medium on Colossus);
`"backgroundPeople"`: false for none; `"hiddenLife"`: false for none.
