# FIFA-IQ

FIFA-IQ is a football intelligence web app: live and recent football data (fixtures, results, live scores, teams, players) plus match outcome prediction for international matches, with user and admin dashboards.

## Features

- **Fixtures, Results & Scorecards, Live Scores**: real data from football-data.org, with head-to-head records.
- **Teams and Players**: club profiles, squads, league tables, top scorers and player profiles (photos and bios from TheSportsDB; missing photos are filled from Wikipedia / Wikimedia Commons). FC Barcelona is the featured club.
- **Match Prediction** (international matches only): home / draw / away probabilities from a deep-learning model, with the reasons behind each forecast. Predictions can be saved and are **graded automatically** against real results. A built-in **model check** grades the model on the 2026 World Cup. A **"What if?"** panel reruns the same model with changed inputs (venue, match type, form, a hypothetical rating) to show how each input moves the prediction; scenarios are never saved.
- **Fan vs AI League**: pick upcoming results before kick-off (3 points for the exact score, 1 for the result) and compete with the FIFA-IQ model, which picks every match: club Elo for club games (`ml/reports/club_elo.md`), the deep-learning model for internationals.
- **Ask the match**: on a finished match's scorecard, ask a short question in English or Bangla. The answer is built only from that match's data (score, goals, cards, substitutions, line-ups, venue, referee, head-to-head, table positions and the model's pre-match probabilities), with the facts it used shown under it. Questions the data can't answer (possession, shots, xG) are marked "Not in this match's data". Answers are cached, so a repeated question costs no AI quota.
- **Ask about the club**: on a club's page, ask about its history (legends, all-time top scorers, honours, memorable matches, coaches, founding, stadium) in English or Bangla. Answers (80 words at most) come only from the club's English Wikipedia article, show the sections used and the article's date, and always link to the article. Numbers that aren't in the article are never shown. Clubs only for now.
- **Football history**: every men's World Cup since 1930 (hosts, champions, finals, goals per match), computed from the results dataset.
- **Legends**: Lionel Messi as the GOAT and a Hall of Fame of 181 other male legends, searchable and filterable by decade, nation and position, each with a detail page. Built offline by `backend/scripts/legends_import.py` from Wikidata (CC0), Wikipedia (CC BY-SA 4.0) and freely licensed Wikimedia Commons photos; the app never calls them per request. Every text and photo is credited; see [`backend/data/legends/ATTRIBUTION.md`](backend/data/legends/ATTRIBUTION.md).
- **News**: football headlines from ESPN's feed on the homepage, on `/news` and on the clubs' pages, each with its source and a link to the article. Off until an admin switches it on.
- **User dashboard**: your place in the Fan vs AI League with the next match to pick, your prediction history and grades, the featured club, upcoming fixtures and recent results.
- **Admin dashboard**: users, prediction activity, the Fan vs AI League, model accuracy and data date, background job status and external API health; also reported comments and messages, muted users, hidden profiles, who can see Community, its rooms and the clubs people ask a room for, a form to send notices, a moderation log and who is a moderator.

> **Prediction model (`dl-2.0`):** the average of 3 neural networks with 232 inputs each (PyTorch, 232 → 256 → 128 → 64 → 3), trained on 29,946 internationals from 1994 up to 11 June 2026. The inputs are Elo ratings, form over several lengths, results against expectation, goalscorers, World Cup history, earlier meetings, venue and match type. On the **2026 World Cup, 104 matches it never saw**, it had 71 results right (68.3%), against 68 for Elo alone and 69 for a network with 20 inputs. That is a difference of only a few matches. Its Brier score there is 0.488, against 0.497 for Elo alone; guessing scores 0.667. **A bigger test** of the same kind of network, on 8,588 internationals since June 2018, gives 61.4% against 60.6% for Elo alone. There the networks were trained again for each period, only on earlier matches, so it is not a test of the weights on this site, and its percentages can't be compared with those of the World Cup. Full report: `ml/reports/evaluation_dl2.md`. The model before it, `dl-1.0`, is still there as a way back (`ml/reports/evaluation.md`).
>
> **Data:** results, goalscorers and shootouts of international matches from [martj42/international_results](https://github.com/martj42/international_results), public domain (CC0).

## Sign-up, tours and alerts

### Email confirmation

When "Confirm email" is on in Supabase, sign-up ends on a "Confirm your email" screen. The link in the email opens the app and signs the user in. If the link has expired, or someone signs in before confirming, the sign-in page offers a new one (at most one a minute per address). The screen is the same whether or not the address already has an account. Google sign-in needs no confirmation. Setup: [DEPLOY.md](DEPLOY.md#confirm-email).

### Page tours

A short tour opens the first time a user visits each of 15 pages: dashboard, live scores, fixtures, results, scorecard, team, players, player, prediction, league, history, legends, legend, notifications and profile. **Skip** closes one tour and **Skip all tours** stops them all; **Replay tours** on the profile page brings them back. What a user has seen is saved with their account, so tours don't repeat on another device. Admins and signed-out visitors get no tours.

### Live toasts

Small pop-ups inside the app, at most three at a time, while its tab is visible:

- **New notifications** arrive through Supabase Realtime. The app also checks every minute, so they still arrive if Realtime is off or disconnected.
- **Kick-offs and full time** are also checked by the page itself every minute, for followed clubs and national teams, and for the clubs of followed players. It shares its key with the server's notification, so each is shown once. Scores are delayed on the free data tier.
- **Goals** come only from the server (see "Goals and countdowns") and are shown as a card: a ball flying into the net, both crests, the new score, and the scorer if the name is known in time (see "Goals, red cards and scorers"). **Red cards** have their own card. At most two cards at once, one on a phone; further goals are ordinary toasts.

The "Pop-up notifications" switch and the notification types in the settings control them. Browser pop-ups for background tabs are a separate switch, off by default.

### The match page updates by itself

While a match is on or about to start, its page (`/results/:id`) follows the live feed that the app asks for every minute anyway (`useLiveMatch.js`): there is no second timer, and a hidden tab asks nothing. A new score or status shows at once and is said once to screen readers. The match, its scorers and its cards are then loaded again from the backend's cache; the scorers twice more, minutes apart, if they are still behind the score. An older answer never replaces a newer one, and a failed one changes nothing. When the match leaves the feed, the page asks until the match itself says that it is over, and is then the finished scorecard. The browser tab has the score too.

### Match countdown and "Notify me"

Upcoming matches show the time to kick-off: days and hours, then hours and minutes, then minutes and seconds in the last hour. After kick-off time they show "Starting soon" until the live feed has the match, then "Live".

The bell on an upcoming match ("Notify me") gives alerts 1 hour and 15 minutes before kick-off, at kick-off, for goals and at full time. The list is in the account, so it is the same on every device: at most 20 matches, and the server takes the match's data from its own football data. A match leaves the list after full time, or 7 days after its kick-off, and a moved kick-off is followed. A list from before, kept in the browser, is added to the account once.

### Goals and countdowns

The server looks for goals itself (`backend/app/services/live_watcher.py`), so they are in the bell also when the site was closed, and on the devices where people turned notifications on (below). While a match is on or about to start, it looks at the live feed once a minute, the same cached copy the site uses. Otherwise it only looks at the list of matches every 5 minutes.

- **Who gets goals, kick-offs and results:** people whose favourite club or national team plays, who follow one of the teams or a player of these clubs, or who chose "Notify me" for the match.
- **Who gets "1 hour to kick-off" and "15 minutes to kick-off":** people whose favourite club plays, or who chose "Notify me". One that would be more than 5 minutes late isn't sent.
- **Whoever knows first:** goals and kick-offs come from football-data.org, minutes late, or from API-Football if it is set up (see "Goals, red cards and scorers"). Both have the same keys and texts, so nobody gets one twice.
- **One score per match:** an answer with fewer goals can be an older one, so it isn't a goal taken back by itself. That needs a VAR event, or two answers at least a minute apart from the live feed (or API-Football) after it had shown the goal, or 15 minutes in which the feed never has it. After that the same score counts as a goal again, but the same player in the same minute is always the same goal.
- **The site shows what was told:** for 15 minutes, live scores, the match page and the lists of matches have at least the score of the notification (`backend/app/services/told_scores.py`). Matches that are over, what is saved, tables, grading, the League and predictions have football-data.org's own score.
- **Goals:** several between two looks at football-data.org are one notification with the newest score. A goal taken back sends nothing. The known scores are saved, so a restart neither repeats nor loses a goal. After more than 15 minutes without an answer from the football data, it takes over the scores and sends nothing old.
- **The bell** keeps one line per match: at full time the goals, red cards, countdowns and the kick-off leave it, and the result stays.
- **Switches:** "Goals and red cards" and "Countdown to kick-off" in the notification settings, both on by default. On `/admin`, "Background jobs" shows the live watcher and has a switch that turns both off for everyone.

### Goals, red cards and scorers

The fastest goals and kick-offs, who scored, and red cards come from [API-Football](https://www.api-football.com) (`backend/app/services/live_events.py`), if `API_FOOTBALL_KEY` is set. One request answers with all matches in play and their events. A goal is told from it only if that is certain: the match is in play and not in a penalty shoot-out, its goals are exactly those of its score, the goal is at most 15 minutes old, and no VAR decision against a goal comes after it. Otherwise, and if API-Football fails, is slow or has no requests left, goals and kick-offs go out as football-data.org has them, and a goal perhaps without a name. Results and everything that is counted come only from football-data.org.

- **Requests:** 100 a day, and the last 10 stay unused. Only the live watcher asks, never a page, and only while a match is in play in which somebody would get an alert, not while all of those are at half-time. Its own answers say so: it starts 2 minutes after the kick-off time and stops when the match is gone from them. The time between two requests is what such matches still take that day, divided by the requests left, and at least 2 minutes. That is about 50 requests on a day with one match, and 90 on a full Saturday, one every 6 minutes on average. It doesn't depend on the number of users.
- **Whose matches:** which teams people have as favourites or follow is read once an hour, "Notify me" every 5 minutes. A new favourite can take up to an hour to count, but only for when it asks: the alerts themselves always go to the right people.
- **A goal that football-data.org has first** asks at once for the name, if the last request is over a minute old and enough are left to look every 15 minutes until the last match ends. It waits 4 seconds at most. The scorer is named only if the goals of both sides fit the score, and there is no second notification to add a name.
- **A red card** is sent once per player and match, also for a second yellow, and not if it is more than 15 minutes old, came after the final whistle or is for a coach. The same people get it as goals.
- **Finding the match:** by competition, kick-off and both teams. If that isn't certain, nothing is sent from it, and `/admin` lists it under "Matches not found there".
- **Admin:** `/admin`, "Background jobs", live watcher: whether the key is set, requests used and left, the last answer, red cards sent and matches not found.

### Notifications on phones and computers

In the notification settings, "Notifications on this device" sends everything that comes into the bell to that phone or computer too, while the site is closed (Web Push). The switches for the kinds of notification are the same.

- **Where it works:** current Chrome, Edge, Firefox and Safari. On an iPhone or iPad only after "Add to Home Screen" (iOS 16.4 or later). Brave needs "Use Google services for push messaging" turned on. The setting says what is missing.
- **One line per match:** countdowns, kick-off, goals and full time replace each other, and each one makes a sound. A red card has a line of its own beside it. Goals and red cards have a big picture on systems that show one, such as Android.
- **While the site is open and visible on a device**, that device gets the toast or goal card only. The older "Browser pop-ups" stay off where this is on.
- **Devices:** at most 10 per person; the one unused for longest goes. A device belongs to one account at a time: signing out removes it, and so does deleting the account or an address that no longer exists.
- **How fast:** normally within 10 seconds of the line in the bell. A goal, kick-off or countdown that is more than 10 minutes old isn't sent any more, everything else after 2 hours. If the server stops in the middle, the few it was sending can be lost; none comes twice.
- **"People are talking":** when 15 different people have written in one Community room within 30 minutes, the people of that room get one notification, on devices only. In a club room these are its members; in General and match rooms, whoever has opened the room. Not those who wrote, are there now, or switched "People are talking in Community" off. At most 7 a day, and an hour between two.
- **Asking for it:** shortly after they have opened the site, a box asks signed-in people once whether to turn notifications on for this device. Coming back after 30 minutes or more in the background counts as opening it too. The browser's own question only follows a tap on "Turn on notifications". After "Not now" the box comes once more, 7 days later at the earliest, and never for someone who turned the device off by hand. It stays away if they are on already or can't work here, and it waits for the next visit if a notice, an invitation, a goal or a tour was there first. While someone has the bell, a menu or a dialog open it only waits until that is closed. The small question after "Notify me" and this box are at least 7 days apart.
- **Turning it on** can take half a minute. It goes on in the background, on any page, and a toast says how it went. If the site is closed before that, the next visit of the same person finishes it.
- **Signing in again:** if a device was on when its person signed out there, it is on again when the same person signs in there. Not for another account, not after "Sign out of all devices", and not if it was turned off by hand or removed from the list.
- **Admin:** `/admin`, "Phone notifications": a switch for everyone, one for asking people to turn them on, how many people and devices, sent and failed in 24 hours, the last problem, and the four numbers of "People are talking".

It needs two keys on the server ([DEPLOY.md](DEPLOY.md#notifications-on-phones-and-computers)). Without them everything else works, and the setting says that phone notifications aren't ready.

How it works: the database puts new notifications into a queue (`backend/supabase_push.sql`), `backend/app/services/push_sender.py` takes them out and sends them, and `web_push.py` encrypts them for each device and lets the server call only the push services of Google, Mozilla, Apple and Microsoft. In the page: `frontend/public/push-sw.js` (part of the service worker), `frontend/src/utils/push.js`, `frontend/src/context/PushDeviceContext.jsx`, `frontend/src/components/notifications/DeviceSettings.jsx`, and `AskNotifications.jsx` (when the box opens) with `AskBox.jsx` beside it.

### Weekly email

On Monday at 08:00 in their own time zone, people who said yes get an email about their favourite club: results, the place in the table, the next two matches, a scorer, and their points against the AI in the last League round. Or once a month, on the first Monday, about the month before. Every sentence is put together from facts the site already has, without AI, and a part without data is left out.

- **Only after a yes:** someone with a favourite club is asked once, on the Dashboard, and closing the box means no. On `/welcome` there is a box that isn't ticked beforehand. It can be changed in the notification settings at any time. The server keeps when and where the answer was given, and the time zone.
- **Where it goes:** to the confirmed address the account has at that moment.
- **Nothing to say:** if the club had no match in the period and has none in the next 7 days, no email is sent.
- **Pictures:** one of four drawings in the club's colours (`club_art.py`), a happy one after a win. Each is made once per club, by a process of its own with low priority, and kept in Supabase Storage. If that fails, the email goes without it.
- **How many:** at most 240 in 24 hours, so that 60 of the email provider's 300 a day stay free for sign-ups and password resets. The rest go out on the next days at 08:00, until Friday, and whoever got none is first the next week.
- **Never twice:** each email is noted in the database before it is handed over. If no answer comes back, it counts as "unknown" and isn't sent again.
- **Stopping it:** the link in the email works without signing in, and the page has a button to turn it back on.
- **Football data:** from the season lists that are cached anyway, at most 5 requests a minute, after live scores and notifications.
- **Admin:** `/admin`, "Weekly email": the switch (off at first; while it is off nobody is asked and nothing is sent), how many get it, how last Monday went, "Send me a test" to the admin's own address, and "See the email".

It needs `BREVO_API_KEY` and its SQL file ([DEPLOY.md](DEPLOY.md#weekly-email)). Without the key nothing of it can be seen.

How it works: `backend/app/services/weekly_email.py` (when and to whom), `weekly_facts.py` (what happened), `weekly_mail.py` (the email), `weekly_choices.py` (the database), `brevo.py` (sending), `club_pictures.py` and `club_colours.py`; in the page `AskWeeklyEmail.jsx` and `WeeklyEmailSettings.jsx` in `frontend/src/components/notifications/`, `frontend/src/pages/WeeklyEmail.jsx` and `frontend/src/components/admin/WeeklyEmailPanel.jsx`. The PNGs are drawn with [resvg_py](https://github.com/baseplate-admin/resvg-py) (MIT).

### News

Football headlines from one source, ESPN's public football feed (`https://www.espn.com/espn/rss/soccer/news`). No key and no SQL are needed.

- **What is shown:** ESPN's headline, its own summary (only for the first one on a club's page) and the time, unchanged, with "ESPN" at each one and the feed's own link, which opens espn.com in a new tab. No pictures, no logos, no article texts. This follows [ESPN's rules for its feeds](https://www.espn.com/espn/news/story?id=3437834): show only what is in the feed, name ESPN, use its links, change nothing and put no advertising in it.
- **Loading:** one background job, about every 15 minutes while News is on, never because of a visitor. Headlines are kept in memory only, for 7 days at most, and their texts never go to the database, the logs or an AI. After a restart there is what the feed has then.
- **Sorting** is done by code: Transfers, Match, Injuries or Team from clear words in the headline and summary, and the clubs in the team list from the headline only. If it isn't clear, there is no topic or club: a review's "worst signings" are no transfer, and "City", "United" or "Real" alone is nobody. News about women's teams is in News, but not under the men's club. Betting tips, odds and offers are left out.
- **"Trending now":** clubs and players in at least 2 headlines of the last 24 hours whose age is known. With fewer than 3 names there is no box.
- **Homepage:** "In the news" has up to five tiles, which turn. "Pause" stops them; a tile waits while the mouse or the focus is on it, and nothing moves with reduced motion. "Community" has only today's (UTC) number of messages per room, and only while everyone can see Community. The section loads when the reader comes near it.
- **Ages:** the time in the feed isn't when an article was published; it can jump forward for many headlines at once. So the earliest time a headline ever had counts, also for the 7 days. If the last good load was more than 2 hours ago, or there was none, nobody can know how old the headlines new to us are: they are shown as "ESPN" without an age, below the others. The times are saved in `notifier_state` (`news_seen`), by id and without a text, and an id is forgotten 7 days after it was last in the feed.
- **Time zones:** the feed calls its times "EST" also in ESPN's regional editions, where they are local times. If several headlines would be in the future, the server takes the region that fits, and `/admin` says which.
- **Admin:** `/admin`, "News": the switch (off at first; while it is off visitors see nothing of it), ESPN's last answer, "Load now", and the latest 20 headlines, each with "Hide". A hidden headline is saved as an id only and forgotten after 7 days. Switching and hiding are in the moderation log.

How it works: `backend/app/services/news_feed.py` (reading the feed; `SOURCES` is the list of sources), `news_sort.py` (topics, clubs, names) and `news.py` (the job, the 7 days and the answers); in the page `components/news/`, `pages/News.jsx` and `components/admin/NewsPanel.jsx`. The headlines in the tests are made up.

### Notification sound

Toasts play a short chime: a soft one for notifications, countdowns and kick-offs, a brighter one for goals and full time, and three quick notes for people talking or mentioning you in Community. Browsers allow sound only after the first click or tap on the page. There is at most one chime every 2 seconds. The "Notification sound" switch is on by default and saved per user in that browser.

### Match comments

Signed-in users comment on a match's scorecard, reply to comments, like other people's comments and report them. New comments, replies and like counts appear live. A comment's author gets a notification about likes ("Likes on my comments" in the settings turns it off).

The logo of the author's favourite club is next to their name, looked up in the app's own team list. After a change of club it changes on earlier comments too.

Replies are one level deep and sit closed under their comment ("View 3 replies"). Answering a reply adds to the same thread and starts the text with "@Name", which can be changed. Replies follow the same rules as comments: 500 characters, the word filter, the posting limit, likes, reports and hiding. The comment's author is told about replies, and so is the author of a reply that was answered ("Replies to my comments" turns both off). Only comments count in the section's total and can become top fan comments. Deleting a comment deletes its replies.

A comment with **3 or more reports is hidden** from everyone except its author until an admin or moderator decides. A hidden comment hides its replies too. Admins and moderators see it marked "Hidden (3 reports)". The "Reported comments" panel on `/admin` lists hidden comments first, then the latest reported. **Remove comment** deletes one for everyone; **Keep and clear reports** shows it again. Both are recorded in the moderation log. Moderators have the "Reported comments" panel on `/moderation`, linked in the sidebar for them and for admins. The author isn't told that a comment was reported or hidden. Nobody can like or report a comment they can't see, and the number of replies leaves out hidden ones, except for their author, admins and moderators. Who may do this is decided in one place, `can_moderate` in `backend/app/services/profiles.py`: admins and moderators. Moderators can't decide on their own comments, and never see emails or user ids.

### Fan cards

Clicking a name or photo in the comments, the replies, the top fan comments or the Fan vs AI leaderboard opens that person's fan card, a box over the page. It loads only when it is opened, and until then shows the name, photo and club that the page already shows.

**Every fan card is public to signed-in users**; there is no switch to turn it off. Sign-up, the "Complete your profile" page and the profile settings say so. A card shows:

- photo, name, the month they joined, favourite club (the card is in its colours) and national team, and "Moderator" or "Admin"
- this season's rank, points and accuracy in the Fan vs AI League, and in how many matches they got more points than the model ("Beat the AI")
- how many comments and replies they wrote and the likes on them, the most liked one and the latest five, each linked to its match

It never shows an email or user id, other follows, mutes, reports, or hidden and deleted comments.

- **Off the leaderboard**: no league numbers on the card.
- **A leaderboard name that isn't their own name** (even one that differs only in capital letters): the row has no photo and opens no card, and their card has no league numbers, so nothing tells whose row it is.
- **A hidden profile** shows only the neutral name and the club.

### Admins and moderators

| | Moderator | Admin |
|---|---|---|
| Remove or keep comments and messages, see hidden ones | yes, except their own | yes |
| Mute and unmute people, change how long | yes | yes |
| Hide a profile and show it again | yes | yes |
| Where | `/moderation` | `/moderation` and `/admin` |
| See the moderation log and emails | no | yes |
| Make and remove moderators | no | yes |
| Send announcements | no | yes |
| Make a Community room read-only, or open it again | yes | yes |
| Close a room, or open a closed one | no | yes |
| Change who can see Community | no | yes |
| Make and delete a match room | no | yes |
| Approve or decline a requested room | no | yes |
| Everything else on `/admin` | no | yes |

**Moderators** are made and removed on `/admin`, in the Role column of the "Users" table; the "Moderators" filter lists them. The change counts from their next request, and a page they already have open shows it after a reload. Nobody can change their own role or an admin's there, and someone who is muted, or whose profile is hidden, can't become a moderator. **Admins** are made only with SQL ([Make an admin](#5-make-an-admin)), so a stolen admin session can't create more of them.

**Mutes** stop someone from posting and editing comments and replies, and from writing, reacting and requesting a room in Community, for 1 hour, 24 hours or 7 days. They see under the text box about how long it still takes; likes, reports and deleting still work. Admins and moderators can't be muted.

- **On a scorecard**, in "All fan comments", moderators and admins have a red "Mute" button on other people's comments, which asks first. While the author is muted, all their comments show a green "Unmute" instead, which works at once.
- **On `/moderation` and `/admin`**, the "Reported comments" panel has the same buttons and shows "Muted · 3 hours left". The "Muted users" panel lists who is muted and for how long still, with "Unmute" and "Change time" (1 hour, 24 hours or 7 days from now, instead of the time left).
- **In Community**, moderators and admins can mute from a message, in the room and in the "Reported messages" panel.

Only moderators and admins are told who is muted.

**Hiding a profile** replaces someone's name and photo for everyone else, until a moderator or admin shows the profile again. It is for a name or photo that shouldn't be seen; it doesn't stop the person from posting (that is a mute).

- **On their comments and replies**, also old ones, the name becomes a neutral one such as "Fan ab12" and the photo goes. On **the leaderboard** their row says "Anonymous fan", like the row of someone who chose not to be shown, so that nobody can tell from the two names which row was theirs. New comments, a changed name and a new photo stay hidden too.
- **Showing it again** puts back the name and photo their account has at that moment.
- **Where**: "Hide profile" on their fan card and in the "Reported comments" and "Reported messages" panels, which asks first, and the "Hidden profiles" panel with the real name and "Show profile again". Both panels are on `/moderation` and `/admin`. You can't hide yourself, moderators or admins.
- Notifications that were sent before keep the name they were sent with.

**The moderation log** on `/admin` shows the latest 200 entries: comments and messages removed or kept, mutes (also changed ones), their early ends, profiles hidden and shown again, role changes, announcements, rooms made read-only, closed or opened again, match rooms made and deleted, requested rooms approved or declined, and who can see Community, with who did it, when and to whom. Entries about a message or a room name the room. It keeps the text of the comment or message, until its author deletes their account. The text of an announcement to one person goes with that person's account; one to a group stays.

### Account notices and announcements

Both arrive as a toast and in the bell. Clicking one opens a message box with the whole text. They have no switch in the notification settings; the "Pop-up notifications" switch still decides about the toast.

**Account notices** are sent by the app when a moderator or admin:

- makes someone a moderator, or takes the role away
- mutes someone (with how long, until when, and the start of the comment or message), changes the time, or unmutes them
- removes someone's comment or reply (with the match and the start of the text)
- removes someone's message in Community (with the room and the start of the text)
- hides someone's profile, or shows it again
- approves the room that someone asked for (with a link to it), or declines it

They never say who did it. If a notice can't be sent, the action still counts and the failure is in the backend's log. Nobody is told about a comment or message that reports have hidden, reports that were cleared, a mute that ran out, or replies that went with a removed comment. Admins get no notice about removing their own comment or message.

**Announcements** are written by an admin in the "Send notice" panel on `/admin`, and are amber with a megaphone. They go to everyone, to the moderators (including admins) or to one user, found by name or email. The title can have 80 characters and the message 500, as plain text. "Preview" shows the real message box; "Send notice" first asks, with the number of people. People don't see which admin sent it.

- The same announcement again within 10 minutes reaches nobody twice, also if they deleted the first one. So it is safe to try again after an error.
- A sent announcement can't be taken back, and people who sign up later don't get it.
- Notices are deleted after 60 days, like all notifications.

### Community (chat rooms)

Only admins can use it until an admin changes that on `/admin`. For everyone else there is no menu item, `/community` is a page that doesn't exist, and every request gets the same "not available" answer.

- **Invitation**: a favourite club comes with one invitation to its room: a notification, and a question on the next page, with "Join" and "Not now" (Escape is "Not now"). Both are the same invitation: answering one closes the other, at once in the other tabs of that browser and within a minute on other devices. It is sent once per person and club, ever: when someone who can see Community picks a club, and to everyone who has one when an admin opens Community to everyone. The question never comes during sign-up, on top of a box or a tour, or while someone types. Nobody is invited to a room they are in or that is closed, and nobody joins without pressing "Join"; who is in 3 rooms can choose one to leave.
- **Sending them to everyone** runs in the background, 100 accounts at a time with short pauses. After a restart it goes on where it was needed; nobody gets two. "Community invitations" under "Background jobs" on `/admin` shows the last run, and the "Community" panel how many were sent and what people answered. If Community is closed again, the notifications go away; who hasn't answered is asked again once it is back.
- **Floating button**: on every signed-in page except Community, sign-up and Welcome, for people who can see Community. It may float over text and pictures, but gives way to what people tap or type in, to toasts and to open boxes: it moves up a little, or goes away if that doesn't help. It also goes away while the page scrolls down and while someone types. At the end of a page there is always room for it.
- **"Say hello"**: a toast when 3 or more other people are online in one of your club rooms, at most once in 24 hours, with a number and never names. "Say hello" on it opens the room; "Don't show again", or "Say hello in Community" in the notification settings, turns it off. A page asks for this and the invitation in one request when it opens, not every minute.
- **"People are talking"**: a toast when others have written in General or your club rooms in the last 24 hours and since you were last told: "People are talking in General and Barça", or two names "and 1 more". Older unread messages count only in the red numbers. It comes when a page opens and then at most every 15 minutes while its tab is visible, never in Community, while someone types, or on top of a box or a tour, and "Say hello" waits when both are due. Each message is told once, on all your devices together. It leads to the room, or to the list if it names several.
- **Rooms**: General for everyone, and one per club in the team list, made when it is first opened. People join up to 3 club rooms and can read the latest messages of others without joining.
- **Match rooms**: a room for one match, for everyone and without joining; it isn't one of the 3 club rooms. An admin makes it in the "Community" panel on `/admin`: two clubs from the team list or the Champions League, and the app finds their next match. If it finds none, because some cups aren't in the free football data, the admin sets the kick-off. There is one room per match. It opens at once, and the app says so in General, in a message of its own: nobody can react to it, report it or mute its author, and it never counts as unread or as "people are talking".
- **Invitation to a match room**: fans of the two clubs are asked once, "Join the chat?", in a box and in the bell; whoever opens the site later is asked too, until the match is over. The page shows one thing at a time: first the invitation to the club's room, then this one, then "People are talking", then "Say hello". An answer counts for the match, also if its room is deleted and made again, and opening the room is a "Join". "Match rooms in Community" in the notification settings turns the invitations off. Its unread messages and "People are talking" count once you have opened the room.
- **The end of a match room**: at full time, also after extra time and penalties, it becomes read-only and says when it will be deleted, 24 hours later. A new kick-off time is taken over. If the match is postponed or cancelled, the room is read-only and says why; if it gets a new time before it is deleted, it opens again. If an admin set the time, or the football data doesn't answer, it ends 3 and a half hours after the kick-off. A link to a deleted room shows the list with an explanation. While there is a match room, the backend looks once a minute; "Match rooms" under "Background jobs" on `/admin` shows how that went.
- **Messages**: 300 characters, one every 3 seconds and 10 a minute, no editing. The word filter, mutes, neutral names and hidden profiles are those of the comments. Names and photos aren't saved with a message, so hiding a profile also covers old ones.
- **Typing**: "Ana is typing…" above the message box, for people who may write there. The page tells the backend every 3 seconds while someone types; nothing is stored. It goes when the message arrives, or 6 seconds after the last key. It works with 2 to 20 people online in a room (`TYPING_UP_TO` in `community.py`), because each live message counts once more for every listener in Supabase's free limits. All who type in a room share one live message, at most once a second.
- **Mentions**: "@" opens a list of people who wrote in the room in the last 30 days (the latest 100), without hidden profiles, never the members. Up to 3 in a message. The person is saved, not the name: a changed name or a hidden profile also shows on old messages, and the name opens the fan card. Each person gets one notification with a link to the room, unless they can't see the room, aren't in that club room or have switched it off. It goes when the message is deleted, removed or hidden, and doesn't come back if a moderator keeps the message.
- **Reactions**: any emoji on other people's messages, one per person and message, only in rooms you are in. Choosing another one replaces it, the same one takes it back. ⚽ 🔥 👏 😂 😮 are one tap away; "+" opens a box with search, groups, recently used ones, skin tones and all country flags (a sheet from the bottom on phones). A message shows up to 10 different ones and "+3" for the rest. The page and the live messages only get numbers, never who reacted.
- **Which emoji**: the server accepts only those in `backend/data/emoji.txt`. To leave out offensive ones, edit `backend/data/left_out_emoji.txt`: the box gets that list from the server. The box is loaded only when someone opens it (56 KB compressed), and everything in it comes from our own site. For newer emoji see `frontend/scripts/emoji-data.mjs`.
- **Unread messages**: a red number next to each of your rooms in the list, and on the floating button for all of them together: General and the club rooms you are in; "9+" above 9. Your own, hidden and deleted messages don't count. Opening a room marks it as read on all your devices, joining one starts at zero, and General counts from when you first opened it. A page gets the number with the one request it makes when it opens, and asks again only when you return to its tab, at most once a minute, and every 15 minutes together with "People are talking". With unread messages in one room the floating button opens that room; if they are in several, the list with no room open, so nothing is marked as read. If the room was closed or you have left it, it shows the list too.
- **Reports**: once per person. The third one hides a message from everyone but its author, who isn't told, and moderators, who see a mark on it.
- **Moderation** follows the rules for comments. The shield on a message has "Remove" and "Mute"; the "Reported messages" panel on `/moderation` and `/admin` shows the message, its room, its author and how many reported it, never who, with "Keep" and "Hide profile" too. The shield at the top of a room makes it read-only or opens it again, and lets admins close it. Everyone in the room sees these changes live.
- **Fan cards**: a name or photo opens the same card as on comments, where moderators can hide the profile.
- **On `/admin`** (admins only), the "Community" panel sets who can see it: admins, moderators and admins, or everyone. It first asks, with the number of users who get or lose access; the change counts at once. It also lists every room with its members, people online, messages in the last 7 days and state, to make it read-only, close it or open it again. "People are talking", "is typing" and mentions have a switch each: on at first, working at once, and logged. The busiest clubs come first, and with more than 10 rooms there is a search. Match rooms have their own list there, with how many were invited, joined and said "Not now", and "Delete" for a mistake.
- **Requests**: at the end of the list, and when a search finds nothing, people can ask for a room for a club that isn't in the team list. If the club has a room or is in the list, they are offered that room instead. One open request per person and club, at most 3 new ones a day, with the word filter; not while muted. They see their open requests and can take them back; a decided one goes as soon as its notice arrives. The "Requested communities" panel on `/admin` shows each club once with how many people asked and when, never who. An admin can correct the name and approve it, or decline; both ask first. Nobody is put into the new room. This panel and "Reported messages" on `/admin` update themselves once a minute while the tab is visible, and when it is opened again; the row you are working in stays as it is. "FC Barcelona", "barcelona" and "F.C. Barcelona" are the same club; "Barcelona SC" isn't.
- **Clean-up**: messages are deleted after 30 days, and match rooms 24 hours after they end. A reported message there stays until a moderator decides, at most those 30 days. The job runs a minute after the server starts and then every hour while it is awake; "Background jobs" on `/admin` shows its last run and what it deleted. What is too old is never loaded, even if the job hasn't run.
- **The page**: `/community` uses the full width of the screen. It lists General, the user's club rooms, their favourite club's room, and rooms with members; the search finds every other club. Each room wears its club's colours (`frontend/src/components/community/roomLook.js`), checked for readable text in dark and light. A requested club has the site's colours and its initials.
- **Live**: the backend sends new messages and numbers of reactions together, at most once a second and more slowly with more people online, to stay within Supabase's free limit. The room says "Live" while it listens. If Realtime is down it says so, and open pages find new messages within a minute.
- **Online numbers** are counted in the backend's memory, never with names. They are unknown in the first minute after a start.

How it works: `backend/app/services/community.py`, `community_live.py`, `community_online.py`, `community_moderation.py`, `community_requests.py`, `community_invites.py`, `community_matches.py` and `community_cleanup.py`; in the page `frontend/src/hooks/useRoom.js`, `useRoomChannel.js` and `useReadRoom.js`, and `CommunityPrompts.jsx`, `InviteBox.jsx`, `MatchInviteBox.jsx`, `CommunityButton.jsx`, `Reactions.jsx`, `EmojiBox.jsx`, `Typing.jsx` and `MentionList.jsx` in `frontend/src/components/community/`. Who may listen to a room: [DEPLOY.md](DEPLOY.md#community-chat-rooms).

The emoji box is built with [frimousse](https://github.com/liveblocks/frimousse) (MIT) and emoji names from [emojibase](https://github.com/milesj/emojibase) (MIT). Where a computer has no flags, as on Windows, [country-flag-emoji-polyfill](https://github.com/talkjs/country-flag-emoji-polyfill) (MIT) adds a font with the flags of [Twemoji](https://github.com/jdecked/twemoji) (CC BY 4.0).

## In numbers

Counted from the code on 30 December 2026:

| What | Count |
|---|---|
| Backend tests | 2,522, in 78 files |
| Frontend tests | 1,828, in 146 files |
| Database test scripts | 26, plus the re-run check |
| API endpoints | 139 (136 under `/api/v1`) |
| SQL migration files | 32 |
| Database tables | 47 |
| Frontend pages | 28 |

## Project structure

| Path | What it is |
|---|---|
| `frontend/` | React 19 + Vite + Tailwind CSS single-page app |
| `backend/` | FastAPI API (Python), Supabase for auth and data |
| `backend/supabase_*.sql` | Database schema and migrations (run in the Supabase SQL editor) |
| `backend/app/ml/` | The model's inputs, the served model (NumPy) and its data: results, goalscorers and shootouts |
| `ml/` | Model training (PyTorch; `dl-2.0` in `ml/notebooks/`) and evaluation reports |
| `backend/tests/` | Backend tests (pytest) |

## Setup

### 1. Accounts and keys

- A **Supabase** project (database and authentication).
- A free **football-data.org** API key: <https://www.football-data.org/client/register>.
- TheSportsDB needs no key (its public free key is used).
- A free **Gemini API key** for "Ask the match" (optional): see [Ask the match: AI key](#ask-the-match-ai-key).

### 2. Database

In the Supabase SQL editor, run these files **in order** (each is safe to re-run):

1. `backend/supabase_schema.sql`: teams, matches, predictions and access policies
2. `backend/supabase_football_api.sql`: football API cache and request log
3. `backend/supabase_predictions_grading.sql`: prediction grading and model versions
4. `backend/supabase_follows.sql`: followed clubs, national teams and players
5. `backend/supabase_notifications.sql`: notifications, notification settings and notifier state; also turns on Realtime for new notifications (run it again on a project set up before live toasts were added)
6. `backend/supabase_predictions_fix.sql`: one match row per real fixture, so saved predictions never overwrite each other
7. `backend/supabase_security_policies.sql`: removes browser write access the app doesn't use (predictions, follows, notifications)
8. `backend/supabase_admin_stats.sql`: admin dashboard counts computed in the database (not capped at 1,000 rows)
9. `backend/supabase_league.sql`: Fan vs AI prediction league (picks locked at kick-off, leaderboard)
10. `backend/supabase_league_fairness.sql`: "You vs the model", scored only on the matches you picked
11. `backend/supabase_avatars.sql`: the public-read `avatars` storage bucket; each user can write only under `avatars/<their id>/`, and only the backend under `avatars/shown/`, the copies people see
12. `backend/supabase_profiles.sql`: documents the existing `profiles` table and adds bio, public leaderboard name and visibility (only the backend writes it; `profiles.role` is never used for permissions)
13. `backend/supabase_ai_answers.sql`: the `ai_answers` cache for "Ask the match" (backend only; the browser can't read or write it)
14. `backend/supabase_club_ai.sql`: "Ask about the club": verified Wikipedia page per club (`club_wiki_pages`) and the answer cache (`club_ai_answers`), both backend only
15. `backend/supabase_legends.sql`: the Legends page (`legends`, `legend_clubs`, `legend_national_teams`, `legend_awards`, `legend_media`, `legend_sources`): everyone can read, only the service role writes. Then fill them from the committed files with `cd backend && venv/bin/python -m scripts.legends_seed` (or `--sql legends.sql` to get SQL for psql). To refresh the data itself, run `venv/bin/python -m scripts.legends_import` first (offline job, about 20 minutes; it skips players whose Wikidata item and Wikipedia article haven't changed).
16. `backend/supabase_match_comments.sql`: match comments, likes and reports (`match_comments`, `comment_likes`, `comment_reports`): signed-in users can read comments, only the backend writes; also turns on Realtime for new comments and like counts
17. `backend/supabase_comment_moderation.sql`: hides a comment with 3 or more reports from everyone except its author until an admin decides (`match_comments.hidden_at`, a trigger and an access policy). **Run it before deploying a backend that uses it**: without it, comments don't load
18. `backend/supabase_comment_replies.sql`: replies to match comments, one level deep (`match_comments.parent_id`, `reply_to_id` and `reply_count`, and two triggers); no new access policies. Deleting a comment deletes its replies. **Run it before deploying a backend that uses it**
19. `backend/supabase_moderation_log.sql`: who did what to which comment or user (`moderation_log`) and short mutes (`user_mutes`), both backend only. Deleting an account erases its text and mute. **Run it before deploying a backend that uses it**: without it, admins can't remove or keep comments
20. `backend/supabase_browser_access.sql`: removes old access policies some databases still have (public read and open inserts on `predictions`, among others) and the browser's write access to `teams`, `matches`, `predictions`, `profiles`, `notification_prefs` and an unused `feedback` table. Only deleting your own predictions stays
21. `backend/supabase_comment_privacy.sql`: browsers can read only the comment columns the app shows, not whose comment it is or whether it is hidden; a hidden comment's replies are hidden with it, and hiding sends its author no live update. `reply_count` now counts hidden replies too; the backend leaves out those a user can't see. **Run it before deploying a backend that uses it**: without it, reply counts are too low where a reply is hidden
22. `backend/supabase_notifications_dismissed.sql`: a deleted notification is marked (`notifications.dismissed_at`) instead of removed, so the notifier doesn't send it again; the clean-up removes it 60 days after it was sent. Browsers can only read their own notifications. **Run it before deploying a backend that uses it**: without it, notifications don't load
23. `backend/supabase_comment_club.sql`: the football-data.org id of the author's favourite club on their comments (`match_comments.author_club_id`), which signed-in users can read. **Run it before deploying a backend that uses it**: without it, nobody can post a comment
24. `backend/supabase_fan_card.sql`: fan cards: a public id on `profiles`, the backend-only table `hidden_profiles`, and `fan_card`, which collects what a card needs. **Run it before deploying a backend that uses it**: without it, the profile page doesn't load and the leaderboard hides all names
25. `backend/supabase_community.sql`: chat rooms, members, messages, reactions, reports, invitations and requests (`chat_*`), all backend only, and who may listen to a room's private Realtime channel. Everything starts for admins only
26. `backend/supabase_community_one_reaction.sql`: one reaction per person and message in chat rooms; of several, the newest stays. **Run it before deploying a backend that uses it**: without it, nobody can react
27. `backend/supabase_community_emoji_unread.sql`: any emoji as a reaction in chat rooms, and unread messages (`chat_reads`). **Run it before deploying a backend that uses it**: without it, Community doesn't load
28. `backend/supabase_community_talking_mentions.sql`: "People are talking" (`chat_alerts`), mentions (`chat_mentions`) and their notifications, and the switches for these and for typing. **Run it before deploying a backend that uses it**: without it, Community doesn't load
29. `backend/supabase_community_match_rooms.sql`: match rooms without a match id, their invitations (`chat_match_invites`), and messages by the app itself, which don't count as unread. **Run it before deploying a backend that uses it**: without it, the invitations and the "Community" panel don't load. It ends with its own check
30. `backend/supabase_live_alerts.sql`: "Notify me" matches in the account (`match_watches`, at most 20 per person, backend only), who gets the alerts about a match, and taking them out of the bell when it is over. **Run it before deploying a backend that uses it**: without it, that backend still starts and works, but without goal alerts, countdowns and "Notify me". It ends with its own check
31. `backend/supabase_push.sql`: notifications on phones and computers: the devices (`push_devices`, at most 10 per person, backend only), what waits to be sent, how it went, and who hears that people are talking in a room. **Run it before deploying a backend that uses it**: without it, that backend still starts and works, but without notifications on devices. It ends with its own check
32. `backend/supabase_weekly_email.sql`: the weekly email: who said yes (`email_choices`), what was sent (`email_sends`), both backend only, and the public Storage bucket `email-art` for its pictures. **Run it before deploying a backend that uses it**: without it, that backend still starts and works, but without the weekly email. It ends with its own check

### 3. Backend

Create `backend/.env`:

```env
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key>    # server only, never in the frontend
FOOTBALL_DATA_API_KEY=<football-data.org key>
# Optional
HIGHLIGHTLY_API_KEY=<highlightly.net key>       # goal scorers, cards, substitutions and lineups on scorecards
HIGHLIGHTLY_DAILY_RESERVE=5                     # stop calling Highlightly when this many daily requests are left
API_FOOTBALL_KEY=<api-football.com key>         # the fastest goals, scorers and red cards in notifications
ALLOWED_ORIGINS=http://localhost:5173           # comma-separated allowed origins (see DEPLOY.md)
FOOTBALL_WARMUP=1                               # background cache warm-up (0 to disable)
NOTIFIER=1                                      # background notifications for followers (0 to disable)
NOTIFIER_INTERVAL_SECONDS=300                   # how often the notifier runs
PHOTO_LINKS=1                                   # gives profile photos links without the user id (0 to pause; see DEPLOY.md)
MEMORY_LOG_INTERVAL_SECONDS=600                 # log the process memory (RSS) this often; 0 to disable
AI_PROVIDER=gemini                              # "Ask the match": gemini (default) or anthropic
GEMINI_API_KEY=<Google AI Studio key>           # server only
VAPID_PRIVATE_KEY=<made by a command>           # notifications on phones and computers; server only (see DEPLOY.md)
VAPID_SUBJECT=<address of the site>             # goes with it
BREVO_API_KEY=<Brevo API key>                   # the weekly email; server only (see DEPLOY.md)
```

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

The API runs at <http://localhost:8000>; interactive docs are at <http://localhost:8000/docs>.

Run the backend with a single worker; background jobs and rate limits are per process. With `--workers` or `WEB_CONCURRENCY` above 1, the warm-up and notifier run once per worker and together exceed football-data.org's 10 requests a minute; the backend logs a warning at startup.

### Ask the match: AI key

"Ask the match" needs an AI key in `backend/.env` only; keys never reach the browser. Without one, cached answers still work and new questions get a friendly "unavailable" message.

**Free Gemini key (default):**

1. Open <https://aistudio.google.com/apikey> and sign in with a Google account.
2. Click **Create API key** (create or pick a Google Cloud project when asked). The free tier needs no billing.
3. Add it to `backend/.env` and restart the backend:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=<your key>
GEMINI_MODEL=gemini-3.1-flash-lite                              # optional; this is the default
GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite,gemini-3.5-flash   # optional; this is the default (set it empty for none)
```

Each fallback model is tried once, in order, when the model before it is busy (503), over quota (429), slow, no longer available to your key (a 404 naming the model) or rejects one of our generation settings (a 400 naming it, e.g. the thinking setting). Any other refusal is not retried: an invalid key, 401/403 or another 400/404. Each attempt gets about 12 seconds and all attempts together at most 28, so a question is answered or fails within 30 seconds. The server log names the model that answered. To see which models your key can use, list them at `https://generativelanguage.googleapis.com/v1beta/models` with your key in the `x-goog-api-key` header.

**Switch to Anthropic (optional):**

```env
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=<your key>
ANTHROPIC_MODEL=claude-haiku-5-5  # optional; this is the default
```

Each user can trigger 20 new AI answers an hour; saved answers are free and unlimited. When the free quota runs out, the panel says so and saved answers keep working.

**Demo safety: pre-generate answers.** To make the suggested questions work with no AI quota on the day, save their answers in both languages ahead of time for the matches you'll show:

```bash
cd backend && source venv/bin/activate
python -m scripts.ask_pregenerate 537785 537790        # match ids from the scorecard URL
python -m scripts.ask_pregenerate 537785 --lang en      # one language only
python -m scripts.ask_pregenerate --team-ids 81 86      # clubs, for Ask about the club (team id from the club page URL)
```

It prints only counts, skips answers already saved, waits a few seconds between calls (`--spacing`) and stops early if the quota runs out (run it again later to finish). A saved answer is reused until that match's data changes (for clubs: until the Wikipedia article gets a new revision). For clubs it also saves the verified Wikipedia page and caches the article, so the demo needs no Wikipedia call; its Wikipedia requests are spaced about a second apart. For a demo in demo mode, run it with the demo project's `SUPABASE_URL` and key.

### 4. Frontend

Create `frontend/.env`:

```env
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon / publishable key>
VITE_API_BASE_URL=http://localhost:8000/api/v1   # optional, this is the default
VITE_HOME_CAROUSEL_STYLE=deck                    # optional: homepage highlights transition, "deck" (default) or "slide"
```

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. For Google sign-in and email links to come back to your local copy, add `http://localhost:5173/**` to the Redirect URLs in Supabase ([DEPLOY.md](DEPLOY.md#redirect-urls)).

### 5. Make an admin

Roles are in Supabase Auth's `app_metadata`, which users can't change themselves. Sign up in the app first. Then run this in the Supabase SQL editor, with your email in the third line:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
where email = lower('you@example.com')
returning email, raw_app_meta_data ->> 'role' as role;
```

It should answer with one row: your email and `admin`. No row means that no account has that email. Sign out and back in for it to take effect. Admins see `/admin`; regular users see `/dashboard`.

To see all admins and moderators:

```sql
select email, case when raw_app_meta_data ->> 'role' = 'admin' or raw_app_meta_data ->> 'is_admin' = 'true' then 'admin' else 'moderator' end as role
from auth.users
where raw_app_meta_data ->> 'role' in ('admin', 'moderator') or raw_app_meta_data ->> 'is_admin' = 'true'
order by role, email;
```

To take the admin role away again (`is_admin` is an older way to mark admins):

```sql
update auth.users
set raw_app_meta_data = raw_app_meta_data - 'role' - 'is_admin'
where email = lower('you@example.com')
returning email, raw_app_meta_data ->> 'role' as role;
```

The answer should have an empty `role`. The server stops accepting them as an admin within a minute.

## Prediction model

The backend serves the trained model with NumPy only; PyTorch is needed just to train it. A visitor's prediction never trains anything.

`dl-2.0` was trained in the notebook [`ml/notebooks/match_model_dl2.ipynb`](ml/notebooks/match_model_dl2.ipynb) on Kaggle. Its weights, the names of its inputs and its test results are in `backend/app/ml/artifacts/dl-2.0/`. The notebook is the only definition of the 232 inputs; `backend/app/ml/wide_features.py` computes the same ones on the site, and `backend/tests/test_golden.py` compares both on 198 real matches.

```bash
cd ml
python -m venv venv
venv/bin/pip install numpy==2.5.5
venv/bin/python update_data.py   # optional: download the latest results, goalscorers and shootouts
venv/bin/python report_dl2.py    # rewrite ml/reports/evaluation_dl2.md from the saved test results
```

The model before it, `dl-1.0` (one network with 20 inputs), is trained by `train.py`:

```bash
cd ml
venv/bin/pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
venv/bin/python train.py         # ~15 s on a laptop CPU
venv/bin/python train.py --report-only   # rewrite ml/reports/evaluation.* from the saved model (no retraining)
```

Club Elo, used by the prediction league, is checked on a held-back season with `ml/club_elo_report.py` (needs `FOOTBALL_DATA_API_KEY`; about 18 requests, paced for the free tier): 51.4% of 2025/26 results against 44.6% for always picking the home side, Brier 0.596 against 0.646.

`train.py` writes `model.npz` and `meta.json` in `backend/app/ml/artifacts/`, and `ml/reports/evaluation.{md,json}`. Restart the backend afterwards.

`PREDICTION_MODEL` in `backend/.env` chooses the model: `dl` (the default) is `dl-2.0`, `dl-1.0` brings back the model before it, and `baseline` the old formula. Only that one is loaded. If the files of `dl-2.0` are missing or broken, the backend starts with `dl-1.0` and says so in the log. A model whose file doesn't say up to when it was trained (`training_cutoff`) is refused.

With the notifier on (`NOTIFIER=1`), the backend also downloads the latest international results, goalscorers and shootouts once a day and, if they pass the same checks as in `update_data.py`, serves the model with them (same weights, no retraining). If the goalscorers or the shootouts can't be used, their old copy stays and the results are still updated; the notifications job in `/admin` shows it. The prediction page shows "Model data up to <date>".

The model picks the coming week's league fixtures from the notifier. To do that step now (for example on a new deployment, so no fixture shows "The model hasn't picked this match yet"), sign in as an admin and call `POST /api/v1/admin/league/refresh`, or run `cd backend && venv/bin/python -m scripts.league_refresh` (this one updates the database only: a running server keeps its old ratings until it is restarted or the admin endpoint is called).

How leakage is avoided: features for a match use only matches **before** its date; the World Cup test set is excluded from training; and when predicting a match that has already been played (from a fixture link or the model check), the backend uses the local match date and real venue, so the result never feeds into the forecast.

## Tests and checks

From the repository root:

```bash
npm run lint            # frontend ESLint
npm run build           # frontend production build
npm run test:frontend   # frontend unit and component tests (Vitest + Testing Library)
npm run test:backend    # backend tests (pytest; activate backend/venv first)
```

Database tests run the migrations on a throwaway Postgres 16 with a small stand-in for Supabase's `auth` schema, run each one again to check that none brings back access a later one removed, then check the kick-off lock, the league standings, the admin counts, the demo seed functions, the legends tables (filters, search, pagination, read-only access), the match comments tables (access, privacy, likes, reports, hiding, replies, cleanup), the moderation log and mutes (access, cleanup), deleted notifications, the chat tables (access, who may listen, limits, one reaction each, any emoji, unread messages, reports, clean-up) and notifications on devices (access, what is sent once, too late or not at all, who hears that people are talking), and load every committed legend file. CI runs them on every push. Locally, against an empty database you can drop:

```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres backend/tests/sql/run.sh
```

Without a local Postgres, paste `backend/tests/sql/test_league_lock.sql` into the Supabase SQL editor: it runs inside a transaction and rolls back.

### Admin dashboard screenshots

`docs/screenshots/admin/admin-<width>.png` show the admin page at 1440, 1280, 1024, 768 and 390 px with made-up data. To retake them (CI doesn't run this):

```bash
cd frontend
npx playwright install chromium   # once, downloads the browser
npm run screenshots:admin
```

The script starts the dev server with fake Supabase and API addresses, signs in a fake admin, answers every request from `frontend/scripts/admin-screenshot-data.mjs` and blocks other traffic except fonts and flags, so nothing reaches your Supabase project or backend. It fails if any width scrolls sideways.

## Demo mode

`DEMO_MODE=1` makes a demo independent of the free tiers: football data, Wikipedia and the results download are served only from a snapshot in `api_cache`, and nothing outside is called. Sign-up, follows, notifications and league picks stay live. A "Demo data" badge shows in the header. Demo mode always uses a **second Supabase project**, never your normal one; the backend refuses to start in demo mode without it.

1. Create a second free Supabase project for the demo.
2. In its SQL editor, run the twenty-six migrations above in order, then `backend/demo/supabase_demo_seed.sql` (demo project only: never run it in your normal project).
3. Add to `backend/.env` (or export):

   ```env
   DEMO_SUPABASE_URL=https://<demo project>.supabase.co
   DEMO_SUPABASE_SERVICE_ROLE_KEY=<demo project service role key>
   ```

4. On the demo day, with `FOOTBALL_DATA_API_KEY` (and `HIGHLIGHTLY_API_KEY` for scorecards) set, fill the snapshot. It takes a few minutes, paced for the free tier:

   ```bash
   cd backend
   DEMO_MODE=1 venv/bin/python -m scripts.demo_snapshot --match <scorecard match id> --write-demo-league
   ```

   It caches competitions, the onboarding catalog, fixtures for three days, recent results, national teams, the `--match` scorecards (repeatable), the club Elo seasons, the week's league fixtures and the model's picks. `--write-demo-league` adds sample players "Demo fan 1" to "Demo fan 8" with graded picks on the last two rounds, made before each kick-off, and the model's picks for those rounds from club Elo built before them. `/league` then says "Leaderboard includes sample demo players." `--clean-demo-league` deletes the sample players, their picks and the seeded model picks. The script refuses to run unless `DEMO_MODE=1` and `DEMO_SUPABASE_URL` differs from `SUPABASE_URL`.

5. Create `frontend/.env.demo` with the demo project's public settings, so sign-up goes to the demo project:

   ```env
   VITE_SUPABASE_URL=https://<demo project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<demo project anon key>
   ```

6. Run the backend with `DEMO_MODE=1 uvicorn app.main:app --port 8000` and the frontend with `npm run dev -- --mode demo`.

Pages that need data not in the snapshot say "This data isn't in the demo snapshot." instead of calling out.

## Free data tier limits

football-data.org's free plan allows **10 requests per minute**, has **delayed** (not real-time) scores, and no lineups, goal scorers, match statistics or national-team profiles. Scorecards get goal scorers (with minutes and assists), cards, substitutions and lineups from **Highlightly** (free plan: 100 requests a day) for La Liga, the Premier League, Bundesliga, Serie A, Ligue 1, the Champions League and the World Cup. Details are fetched only when a scorecard is opened, and finished matches are cached for 30 days, so a finished match costs about 3 requests once (events that lack a goal just after full time are asked for again after 30 minutes). While a match is on and someone has its page open, its events are asked for again only after a change, at most every 3 minutes. The fastest goals, scorers and red cards in notifications come from **API-Football** (free plan: 100 requests a day), see "Goals, red cards and scorers". The backend caches every response (memory + Supabase), rate-limits itself, serves the last saved copy if the provider fails, and refreshes common data in the background. football-data.org calls La Liga "Primera Division"; `league_name` in `backend/app/services/football.py` gives it its usual name. The app labels data the free tier cannot provide instead of showing invented numbers.

## Security notes

- Keep `.env` files out of version control (they are git-ignored).
- The service role key bypasses database row-level security, so it must only ever be used by the backend.
- Everything under `/api/v1/football` requires a signed-in user. Four public endpoints (under `/api/v1`) also use football-data.org: `/teams/catalog` and `/teams/catalog/{team_id}/squad` for choosing favourites at sign-up, and `/home/highlights` and `/predictions/summary` for the homepage. They answer from the cache and call the API only when the saved copy has expired, so repeating a request costs nothing. The squad endpoint accepts only clubs in the catalogue, which limits it to about one call per club a day. The other public endpoints (history, legends, `/` and `/health`) never call it.
