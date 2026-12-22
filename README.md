# History Games

Two games based on the history of India and the world. They share one set of events (`data/dates.json`).

[Play here](https://shubhmadhavan.github.io/smhistory.github.io/)

## History Shooter
- A ticker runs clockwise along a spiral of dates. Press space, click or tap when it is on the date of the event in the middle.
- Right date: points, with extra for streaks, quick answers and dead-centre hits. Wrong date: minus 50 points and 1 health. Empty track: minus 25 points and half a health.
- Each event stays for three laps, and the dates shrink while you wait.
- Six events make a chapter. After each chapter you pick a relic; from chapter 2 every chapter has a curse.

## Cards from History
- Place each event in the timeline: drag the question, tap a gap, or type a year.
- Three mistakes and it's game over.

## Settings
The cogwheel in both games picks the eras: Ancient, Medieval, Modern and World History. The choice is shared between the games.

## Adding events
Add them to `data/dates.json` as before. Background pictures come from Wikipedia. To choose the article for a new event, add a line to `data/wiki.json`:

    "1757|Battle of Plassey (June 23)": ["Battle of Plassey"]

An optional second article supplies the picture instead. Without a line here, the game searches Wikipedia for the event's name.

## Extra

I have nothing to plug here. But here's a quote:

"Equanimity of mind in success & failure is the true Yoga". ― Bhagavad Gita, 2:48
