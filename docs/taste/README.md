# Cobble's taste

How the videos Cobble makes should look, and how it judges them. The playbook the agent reads (`AGENTS.md`, `skill/SKILL.md`) follows this page. The numbers live in one place in code, `packages/core/src/taste/rules.ts`; change them there when the videos get better, and say why here.

**Every rule loses to the person.** If they ask for a big spinning title, they get it.

## Understanding first

1. **Show it, don't write it.** For every line ask: what would someone want to see here? In this order:
   1. the person's own footage of that thing;
   2. a screen recording or photo of theirs;
   3. a real thing already in a shot (the words on a blackboard);
   4. the speaker's face;
   5. a drawn graphic, only when the idea can't be filmed and is clearer drawn.
2. **One thing to read at a time.** Captions stop while a title or a graphic with words is up. A title never says something different from what is being said.
3. **At most 4 words in a graphic,** on top of its number. No chart for two numbers.
4. **Never give it away.** Nothing appears before the word that brings it in. The most important picture or number lands on its own word, alone.
5. **Time to take it in.** Anything with words is fully still for at least 1.5 s, and at least 0.4 s a word. A clip that is too short stays up longer where it hides nothing, then arrives quicker.

## Pictures

6. **Something new to see every 2 to 4 seconds:** another shot, B-roll, or a slow push. No still shot is held longer than 4 s unless the moment is meant to be held.
7. **B-roll covers about a third** of a talking video when the footage exists. It shows what is being said right then, for at least 1.2 s. It is never the speaker talking to the camera under other words.
8. **The studied reel or the person's style beats these numbers** when there is one: its measured cuts and its B-roll share.

## Framing

9. **The face sits in the upper third,** a quarter to a third of the frame's height in a normal talking shot, with a little space above the hair. Never cut off the top of a head or the eyes by accident. Never blow a clip up past its own pixels.
10. **Don't use a shot that can't be seen.** Too dark, cut off or shaky loses to a better one. If it's the only one, lift the shadows a little, or say so. A desk under one lamp in a dark room can be seen, and is framed on its lit part; a face against a bright window can't.
11. **Neighbouring shots differ** in size or subject, so a cut looks meant. Two moments of one clip from the same place look like one shot with a jump in it.
12. **A picture is calm while it's up.** It starts where nobody is jumping up, sitting down or switching the camera off. Somebody in it is large enough to be seen on a phone.

## Movement and looks

13. **Calm.** Things arrive in about 0.5 s and settle, and leave in about 0.35 s. One thing moves at a time. A slow push takes at least 0.8 s and eases in and out. No bounces, spins, shakes or flying in from the edge.
14. **Quiet and real.** Words use the captions' own look. No dark boxes behind things, no Inter as a headline face, no accent bars, no emoji or stock icons.

## The numbers

Starting points from Peter's notes on two real videos, and from [cooked.](learned-from-cooked.md). "Where" says which.

| Measured | Good | Where |
|---|---|---|
| Text still, at least | 1.5 s, and 0.4 s a word | Peter |
| Words in a graphic, at most | 4 and its number | Peter; cooked. says the same |
| A picture before its word, at most | 0.15 s | cooked. |
| A still shot, at most | 4 s | Peter |
| B-roll, when there is some | 20 to 50% | Peter: about a third, with room both ways |
| A piece of B-roll, at least | 1.2 s | Peter; cooked. says the same |
| Head's height, hair and chin included | 18 to 42% of the frame | Peter: a quarter to a third, with room both ways |
| Middle of the face | 20 to 45% down | Peter: the upper third |
| Hair to the top edge, at least | 2% | Chosen here |
| How bright a face is, at least | 0.16 of 1 | Chosen here, from the first shots of the two videos |
| How bright a picture is, at least | 0.1 of 1, or 0.22 in its brightest fifth | Chosen here, from a desk lit by one lamp |
| Somebody in a piece of B-roll | the head about 20% of the frame, less when their hands matter | Chosen here, after the judge kept saying "small" |
| Enlarged, at most | 1.15 times its own pixels | Chosen here |

## How a cut is judged

1. **It is measured, in code,** every time Cobble makes one, before it says it's ready.
2. **Someone fresh watches it:** an agent with the pictures, the words said and the sound's numbers, and no plan. It first says what each shot shows and what it understood. Then it answers this page as a checklist, each fault with its time.
3. **Two rounds of fixing at most.** Then the person sees it. What they say meanwhile comes first: the fixing stops. After a change to a title or a graphic, only titles and graphics are looked at.

It never predicts views, and it never blocks an export.

## When someone corrects it

"Too fast", "less text", "stop zooming": Cobble does it, then asks once: **Just this video** or **Always**. Always becomes a line in their style that every later cut follows, and that they can read and delete.
