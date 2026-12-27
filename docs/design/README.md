# The design: work as branches

The interface is black and white, and the people bring the colours. Everyone has one colour, and it stays
the same on every page. Work is drawn as what it is for developers, a line with branches: posts are commits
on their author's line, comments fork off, a career is a graph of branches, and the start page shows
DevConnect's own.

- `drawings/`: every page as plain HTML with one stylesheet. Open a file in the browser; put `dark` instead
  of `light` in the `class` of the first `div` to see it at night. They are the template for layout, sizes
  and words, not for code: the app uses Tailwind and one responsive page instead of a phone version. Where a
  drawing differs from this file, this file counts.
- `apps/web/src/app/tokens.css`: all colours and text sizes. A component never contains a colour itself.
- `apps/web/src/lib/hues.ts`: the seven colours of people.

People, posts and projects in the drawings are invented. The live start page shows no invented people: its
examples are marked "Example", and its five lines are real phases of this project with real numbers.

## Colour

| Name                | For                                                                   |
| ------------------- | --------------------------------------------------------------------- |
| `canvas`, `ink`     | the page and its text; the main button is `ink` with text in `canvas` |
| `muted`             | what is less important: dates, hints, counts                          |
| `surface`           | quiet areas: code, chips, projects                                    |
| `line`              | separators and skeletons, never the edge of something you can use     |
| `edge`              | the edge of a field (3:1, so that everyone finds it)                  |
| `success`, `danger` | messages, always with words                                           |
| `focus`             | the outline around what has the keyboard's focus: 3 px, 3 px away     |
| `hue`, `on-hue`     | the colour of the nearest `data-hue`, and text on it                  |

- A hue is for lines, circles, dots and the line under a link. Never for text on the page: amber on white
  can't be read.
- Colour never says something alone. A liked post has a filled heart, a bold number and `aria-pressed`.
- Light or dark follows the device until someone chooses in the header.

## Text

Atkinson Hyperlegible Next and Mono, made by the Braille Institute for people with low vision: letters that
look alike elsewhere (I, l, 1) don't here. Both come from our own server (`apps/web/src/fonts`). Until they
arrive the text stands in Arial, or in its twins on Linux, stretched to the same width (`globals.css`), so
that the page doesn't jump when they do.

| Class          | Size        | For                                              |
| -------------- | ----------- | ------------------------------------------------ |
| `text-name`    | 46 to 84 px | the name on a profile, the start page's headline |
| `text-title`   | 40 to 52 px | the `h1` of every other page                     |
| `text-heading` | 28 to 32 px | `h2`                                             |
| `text-stop`    | 32 or 40 px | `h2` on the start page, from 900 px the larger   |
| `text-number`  | 46 or 68 px | the numbers on the start page, likewise          |
| `text-sub`     | 22 px       | `h2` beside the main column, `h3`                |
| `text-lead`    | 24 px       | the headline on a profile; 20 px on a phone      |
| `text-brand`   | 21 px       | the site's name in the header                    |
| `text-person`  | 19 px       | who wrote a post, the name of a project          |
| `text-post`    | 18 px       | the text of a post; 17 px on a phone             |
| `text-base`    | 17 px       | everything else, comments too                    |
| `text-small`   | 15 px       | dates, hints, counts; nothing is smaller         |

A name on a profile gets smaller until its longest word fits on one line, but not below 28 px: on a phone, only
a word of about 20 letters or more is still broken.

Headings are weight 800, set tight (`-0.03em`) and balanced. Sentences start with a capital letter and
nothing else does; no capitals for decoration.

## The line

|                              | From 640 px | Phone | Comments | Replies |
| ---------------------------- | ----------- | ----- | -------- | ------- |
| circle with face or initials | 48 px       | 36 px | 36 px    | 30 px   |
| thickness                    | 8 px        | 6 px  | 6 px     | 4 px    |
| text starts at               | 80 px       | 50 px | 54 px    | 46 px   |

- Each post draws its own piece, from its circle down to the next post, in its author's colour. The circle
  has a 5 px ring in `canvas`, which cuts the line. The last piece fades out over its last 56 px.
- Under a post, a small branch leads to the number of comments. On the post's own page the line itself turns
  into the comments, and a comment's line turns into its replies. On a phone there is no room for the first of
  these bends: the post's line fades out above the comments.
- Lists that aren't a story in time have no line: people, projects. A project's dot has the colour of its
  language, the same for that language on every profile.
- A photo stands in the circle with a 3 px ring in its owner's colour.
- In the profile editor the same line joins the sections, each with a ring in the next colour.
- Corners are quarter circles. Where lines run beside each other, they turn around the same centre.

## The career graph

- Black is the main line up to today, with a small ring for the last push to each project. Studies and jobs
  are branches, at most five at the same time. A job that starts where another ends goes on in its lane, with
  a ring in between. What still runs ends in a large ring at "today"; an expected end is dotted.
- The branches take the seven colours in their order in time, and the lists below the graph show the same
  colours as dots.
- `lib/career.ts` decides which name fits where, for the narrowest place in which the graph will stand: 712 px
  on a profile (shown from 780 px up, and on paper at 90 %), 540 px on the start page. A name that fits
  nowhere is left out: the lists have it.
- Less than a year is no picture yet: no graph.

## Page

- Content is at most 1,168 px wide, in the middle; 56 px free at the sides, 32 px below 900 px, 16 px on a
  phone. Main column up to 820 px, and beside it 260 to 300 px; below 1,004 px it comes after the main
  column and is as wide as that one.
- Breakpoints: 640 px (phone), 900 px (start page), 1200 px (words beside the start page's lines).
- Header on every page: name, Feed (signed in), Explore, Search, appearance, account. On a phone two rows.
  It doesn't stick to the top.
- Everything that can be tapped is at least 24 px high, buttons 38 to 46 px.
- Buttons and chips are pills, fields have 14 px corners, code and projects 16, menus 18.
- A button says what it does: "Follow", and then "Unfollow", not "Following".
- Nothing jumps. A loading state is as high as what replaces it, or one window high, and what stands below it comes
  after it. Buttons that take each other's place are equally wide.
- Numbers from 1,000 on have a comma.
- A page without content says what to do next. A page that failed says so in one sentence, with "Try again".

## Motion

The lines of the start page draw themselves once, in 1.1 seconds. Nothing else moves by itself, and with
"reduce motion" nothing at all.

## Paper

A printed profile is a CV: always light, no header, buttons, pictures, posts or numbers of followers; links
with their address; skills, then experience and education beside each other, then the projects; no entry is cut by the end of a
page.

## Pictures for links

1200 × 630, drawn on our server (`apps/web/src/lib/server/share`): the person's line, initials and name, and
the headline or the beginning of the post. Always light. They show only letters that our font files have. A
name in another script becomes the username, so no other server is ever asked for a font.
