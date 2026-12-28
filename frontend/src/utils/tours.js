/*
 * The steps of each page's tour. Every sentence describes what the page really does.
 *
 * `target` is a CSS selector (none = a centred step); a step whose target isn't on the page
 * is left out. `unless` / `onlyIf`: leave the step out when that selector is / isn't on the
 * page. Tall sections are pointed at by their heading, so the popover never covers them.
 */
export const TOURS = {
    dashboard: [
        {
            id: 'welcome',
            title: 'Welcome to FIFA-IQ',
            text: 'Here’s a quick look at the main features. It takes under a minute.',
        },
        {
            id: 'fixtures',
            target: '[data-tour="fixtures"]',
            title: 'Fixtures and live scores',
            text: 'The next 7 days of matches from your club’s league, the Champions League and international football. Live Scores, in the menu, shows matches in play.',
        },
        {
            id: 'club',
            target: '[data-tour="club"]',
            title: 'Your club',
            text: 'Your club’s recent form, next match and latest result. Team page opens the full club page, shown in the club’s colours when we have them.',
        },
        {
            id: 'ask-club',
            target: '[data-tour="club-page"]',
            title: 'Ask the club',
            text: 'On the team page, Ask the club answers questions about the club’s history from its Wikipedia article, in English or Bangla.',
        },
        {
            id: 'ask-match',
            target: '[data-tour="results"]',
            title: 'Ask the match',
            text: 'Open any finished match’s scorecard and use Ask the match to ask questions about the game.',
        },
        {
            id: 'predict',
            target: '[data-tour="predict"]',
            title: 'Predict a match',
            text: 'Pick two national teams to see the model’s chances of a home win, a draw and an away win. Predictions you save appear on this dashboard.',
        },
        {
            id: 'league',
            target: '[data-tour="nav-league"]',
            title: 'Fan vs AI League',
            text: 'Pick results before kick-off and see where you rank on the leaderboard against other fans and the FIFA-IQ model.',
        },
        {
            id: 'menu',
            target: '[data-tour="menu"]',
            unless: '[data-tour="nav-league"]',
            title: 'The menu',
            text: 'Fan vs AI League, Legends, Live Scores and every other page are in this menu.',
        },
        {
            id: 'legends',
            target: '[data-tour="nav-legends"]',
            title: 'Legends',
            text: 'Profiles of Lionel Messi and more than a hundred other legends of the men’s game.',
        },
        {
            id: 'notifications',
            target: '[data-tour="notifications"]',
            title: 'Notifications',
            text: 'Alerts about the clubs, national teams and players you follow: match reminders, results, goals and more.',
        },
        {
            id: 'profile',
            target: '[data-tour="account"]',
            title: 'Your profile',
            text: 'Change your club, national team, theme and notification settings.',
        },
        {
            id: 'finish',
            title: 'You’re all set',
            text: 'Each page has its own short tour the first time you open it. You can replay them all from your profile.',
        },
    ],
    live: [
        {
            id: 'status',
            target: '[data-tour="live-status"]',
            title: 'Today’s matches',
            text: 'Switch between matches in play, matches still to come today and matches finished today.',
        },
        {
            id: 'refresh',
            target: '[data-tour="live-refresh"]',
            title: 'Scores refresh themselves',
            text: 'Scores update every 60 seconds, or press Refresh. They are delayed on the free data tier.',
        },
        {
            id: 'scope',
            target: '[data-tour="live-scope"]',
            title: 'Filter the list',
            text: 'Show all matches, only club matches or only international ones.',
        },
        {
            id: 'card',
            target: '[data-tour="live-card"]',
            title: 'Match card',
            text: 'The current score, with a link to the full scorecard.',
        },
        {
            id: 'none',
            target: '[data-tour="live-none"]',
            title: 'Nothing in play',
            text: 'When no match is being played, this shows the next kick-off today, if there is one.',
        },
    ],
    fixtures: [
        {
            id: 'dates',
            target: '[data-tour="fixtures-dates"]',
            title: 'Pick a day',
            text: 'Choose a day, or use the arrows to move back and forward. Times are in your local time.',
        },
        {
            id: 'filters',
            target: '[data-tour="fixtures-filters"]',
            title: 'Find a match',
            text: 'Search by club, national team or referee, or filter by competition and status.',
        },
        {
            id: 'notify',
            target: '[data-tour="notify"]',
            title: 'Notify me',
            text: 'Press the bell for alerts 1 hour and 15 minutes before kick-off, at kick-off, for goals and at full time. They pop up while FIFA-IQ is open on your screen.',
        },
        {
            id: 'open',
            target: '[data-tour="match-link"]',
            title: 'Open the match',
            text: 'See the preview and head-to-head before the game, and the full scorecard after it.',
        },
        {
            id: 'predict',
            target: '[data-tour="match-predict"]',
            title: 'Predict',
            text: 'Upcoming international matches have this button. It fills in both teams for you.',
        },
    ],
    results: [
        {
            id: 'club',
            target: '[data-tour="results-club"]',
            title: 'Your club’s results',
            text: 'Up to five recent results, each marked win, draw or loss, and the points from them.',
        },
        {
            id: 'window',
            target: '[data-tour="results-window"]',
            title: 'Recent results',
            text: 'This list covers the last 3 days. Switch to 7, or search and filter beside it.',
        },
        {
            id: 'row',
            target: '[data-tour="results-row"]',
            title: 'Open a scorecard',
            text: 'Open any match for its scorecard and earlier meetings between the teams.',
        },
    ],
    scorecard: [
        {
            id: 'score',
            target: '[data-tour="match-score"]',
            title: 'The scorecard',
            text: 'The score and match status, with the venue, referee and goalscorers when we have them.',
        },
        {
            id: 'timeline',
            target: '[data-tour="match-timeline"]',
            title: 'Match events',
            text: 'Goals, cards and substitutions in order.',
        },
        {
            id: 'lineups',
            target: '[data-tour="match-lineups"]',
            title: 'Line-ups',
            text: 'The starting players on the pitch, and the bench.',
        },
        {
            id: 'kickoff',
            target: '[data-tour="match-kickoff"]',
            title: 'Before kick-off',
            text: 'The kick-off in your time and a countdown. Press the bell for pop-ups about this match while FIFA-IQ is open on your screen.',
        },
        {
            id: 'h2h',
            target: '[data-tour="match-h2h"]',
            title: 'Previous meetings',
            text: 'Earlier matches between these teams, from the recent seasons we have.',
        },
        {
            id: 'ask',
            target: '[data-tour="ask"]',
            title: 'Ask the match',
            text: 'Ask about the game in English or Bangla. Answers use only this match’s data.',
        },
        {
            id: 'after',
            onlyIf: '[data-tour="match-kickoff"]',
            title: 'After full time',
            text: 'Come back when the match has finished to use Ask the match.',
        },
    ],
    team: [
        {
            id: 'follow',
            target: '[data-tour="follow"]',
            title: 'Follow a club',
            text: 'Following a club brings its results, match reminders, schedule changes and league position changes to your notifications.',
        },
        {
            id: 'tabs',
            target: '[data-tour="team-tabs"]',
            title: 'More about the team',
            text: 'See the full squad, up to 10 upcoming matches and the last 10 results.',
        },
        {
            id: 'season',
            target: '[data-tour="team-season"]',
            title: 'This season',
            text: 'Position, wins, draws, losses and goals, from the league table.',
        },
        {
            id: 'ask',
            target: '[data-tour="ask"]',
            title: 'Ask about the club',
            text: 'Ask about its history in English or Bangla. Answers come from the club’s Wikipedia article.',
        },
    ],
    players: [
        {
            id: 'search',
            target: '[data-tour="player-search"]',
            title: 'Find a player',
            text: 'Type at least two letters to search club and national-team players.',
        },
        {
            id: 'compare',
            target: '[data-tour="players-compare"]',
            title: 'Compare two players',
            text: 'Put two players side by side on this season’s club numbers.',
        },
        {
            id: 'scorers',
            target: '[data-tour="players-league"]',
            title: 'Leading scorers',
            text: 'Up to 25 top scorers in the competition you choose, with goals, assists and penalties.',
        },
    ],
    player: [
        {
            id: 'follow',
            target: '[data-tour="follow"]',
            title: 'Follow a player',
            text: 'Get a notification when this player’s goals or assists go up in the league scorer tables.',
        },
        {
            id: 'season',
            target: '[data-tour="player-season"]',
            title: 'This season',
            text: 'Goals and assists added together. The tiles below show each one, with appearances and penalties.',
        },
        {
            id: 'competitions',
            target: '[data-tour="player-competitions"]',
            title: 'By competition',
            text: 'The same numbers for each competition, from its top-scorer table.',
        },
        {
            id: 'benchmark',
            target: '[data-tour="player-benchmark"]',
            title: 'Benchmark',
            text: 'A comparison with the league’s top scorer, or the next one if this player leads.',
        },
    ],
    predict: [
        {
            id: 'teams',
            target: '[data-tour="predict-teams"]',
            title: 'Choose two teams',
            text: 'Pick a home side and an away side from the national teams the model covers.',
        },
        {
            id: 'settings',
            target: '[data-tour="predict-settings"]',
            title: 'Set the scene',
            text: 'Choose home advantage or a neutral venue, and the type of match.',
        },
        {
            id: 'run',
            target: '[data-tour="predict-run"]',
            title: 'Get the prediction',
            text: 'See the chances of a home win, a draw and an away win. You can then save it to your dashboard.',
        },
        {
            id: 'model',
            target: '[data-tour="predict-model"]',
            title: 'About the model',
            text: 'The model in use and its version. Model check, further down, grades it against real World Cup results.',
        },
    ],
    league: [
        {
            id: 'pick',
            target: '[data-tour="league-pick"]',
            title: 'Make your pick',
            text: 'Choose the result, and an exact score if you like, before kick-off. An exact score earns 3 points, the right result 1.',
        },
        {
            id: 'model',
            target: '[data-tour="league-model"]',
            title: 'The model’s pick',
            text: 'What the FIFA-IQ model picked for the same match, and why.',
        },
        {
            id: 'matches',
            target: '[data-tour="league-match"]',
            title: 'Open matches',
            text: 'Matches from the coming week. Choose one to make your pick.',
        },
        {
            id: 'board',
            target: '[data-tour="league-board"]',
            title: 'Leaderboard',
            text: 'Fans and the model, ranked by points per graded pick.',
        },
        {
            id: 'round',
            target: '[data-tour="league-round"]',
            title: 'Last round',
            text: 'Results from the last finished Monday-to-Sunday round, with your picks and the model’s.',
        },
    ],
    history: [
        {
            id: 'goals',
            target: '[data-tour="history-goals"]',
            title: 'Goals per match',
            text: 'One bar for each men’s World Cup. Point at or tap a bar for its hosts, goals and champion.',
        },
        {
            id: 'milestones',
            target: '[data-tour="history-milestones"]',
            title: 'Milestones',
            text: 'Key moments in the game’s history, each with a link to Wikipedia.',
        },
        {
            id: 'balls',
            target: '[data-tour="history-balls"]',
            title: 'Match balls',
            text: 'World Cup balls since 1970. Swipe or use the arrows to see them all.',
        },
        {
            id: 'table',
            target: '[data-tour="history-table"]',
            title: 'Every World Cup',
            text: 'Hosts, champion, final and goals per match for each tournament.',
        },
    ],
    legends: [
        {
            id: 'search',
            target: '[data-tour="legends-search"]',
            title: 'Find a legend',
            text: 'Search by name, nation or club.',
        },
        {
            id: 'filters',
            target: '[data-tour="legends-filters"]',
            title: 'Narrow the list',
            text: 'Filter by era, region, nation or position.',
        },
        {
            id: 'card',
            target: '[data-tour="legends-card"]',
            title: 'Open a profile',
            text: 'Choose a card for the full profile. See more, below the list, adds the next 12.',
        },
    ],
    legend: [
        {
            id: 'clubs',
            target: '[data-tour="legend-clubs"]',
            title: 'Club career',
            text: 'Years, appearances and goals for each club. A dash means the number isn’t available.',
        },
        {
            id: 'achievements',
            target: '[data-tour="legend-achievements"]',
            title: 'Achievements',
            text: 'Team honours and individual awards, with links to sources.',
        },
        {
            id: 'bio',
            target: '[data-tour="legend-bio"]',
            title: 'Biography',
            text: 'A short biography from Wikipedia, in English and, when we have it, Bangla.',
        },
    ],
    notifications: [
        {
            id: 'list',
            target: '[data-tour="notifications-filter"]',
            title: 'Your notifications',
            text: 'Your latest 50 notifications. Choose Unread to see only the new ones.',
        },
        {
            id: 'popups',
            target: '[data-tour="notifications-popups"]',
            title: 'Pop-ups and sound',
            text: 'Small messages while FIFA-IQ is open, with a sound you can turn off.',
        },
        {
            id: 'browser',
            target: '[data-tour="notifications-browser"]',
            title: 'Browser pop-ups',
            text: 'Alerts from your browser while FIFA-IQ is open in a background tab.',
        },
        {
            id: 'types',
            target: '[data-tour="notifications-types"]',
            title: 'Choose what you get',
            text: 'Turn each kind on or off, such as match reminders, results and league positions.',
        },
    ],
    profile: [
        {
            id: 'tabs',
            target: '[data-tour="profile-tabs"]',
            title: 'Your settings',
            text: 'Profile, football, league, notifications, security and account deletion each have a tab.',
        },
        {
            id: 'football',
            target: '[data-tour="profile-football"]',
            title: 'Your teams',
            text: 'Change your club and national team, and see everything you follow.',
        },
        {
            id: 'league',
            target: '[data-tour="profile-league"]',
            title: 'Leaderboard name',
            text: 'Choose the name other fans see, or hide yourself from the leaderboard.',
        },
        {
            id: 'theme',
            target: '[data-tour="profile-theme"]',
            title: 'Theme',
            text: 'Light, dark or your device’s setting, saved on this device.',
        },
        {
            id: 'replay',
            target: '[data-tour="profile-replay"]',
            title: 'Replay the tours',
            text: 'Show every page’s tour again.',
        },
    ],
}
