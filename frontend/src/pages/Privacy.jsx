import React from 'react'
import LegalPage, { MailLink } from '../components/LegalPage'

const Privacy = () => (
    <LegalPage title="Privacy policy" updated="30 December 2026">
        <p>FIFA-IQ is a free final-year project by students of North East University Bangladesh. This page says what we keep about you, who can see it and how to delete it.</p>
        <h2>What we keep</h2>
        <ul>
            <li><strong>Your account.</strong> Your name and email address, and a photo if you add one. If you sign in with Google, Google gives us your name, email address and profile picture. We can’t see your password.</li>
            <li><strong>What you choose.</strong> Your favourite club and national team, the players and teams you follow, your bio and leaderboard name, the Community rooms you join or ask for, the matches you ask to be told about, and your notification settings.</li>
            <li><strong>What you do.</strong> Saved predictions, League picks, comments, Community messages, likes, reactions and reports.</li>
            <li><strong>Your devices, if you turn on notifications there.</strong> The address and keys your browser gives us for sending them, the kind of device, when you added it and when it last worked. We also note the latest “People are talking” notifications we sent to your devices, and for which room.</li>
            <li><strong>The email about your club, if you ask for it.</strong> We only send it after you said yes. We keep how often you want it, when and where you said yes, when you stopped it, and the time zone of your browser, so that it comes on Monday morning where you are. We also note which of these emails we sent you. If you say no, we keep that answer, so that we don’t ask again.</li>
        </ul>
        <h2>Who can see it</h2>
        <p>Signed-in users can see your name, photo, when you joined, your favourite club and national team, and your comments. They also see your League results, unless you leave the leaderboard or use another name there. Anyone signed in can read what you write in a Community room, even without joining it. Other users never see your email address. The site’s admins can see it, and also when you last signed in, whether you use Google or email, and the predictions you save.</p>
        <h2>How long we keep it</h2>
        <p>Community messages are deleted after 30 days, match rooms 24 hours after the match, and notifications after 60 days. The clean-up can run a little late. A reported message in a match room can stay for up to 30 days, until a moderator has decided. When a moderator decides on a comment or a message, a copy of its text stays in our moderation log until its author’s account is deleted.</p>
        <p>An old profile photo can stay for up to 7 days after you change it. Saved predictions and League picks stay until you delete your account. A report goes when a moderator has decided on it, or when what you reported is deleted. A request for a Community room stays once an admin has decided on it. You can delete your comments and messages yourself, and moderators can remove them too. If a comment is deleted, the replies under it go with it. The matches you ask to be told about go after full time, or normally at the latest about two weeks after kick-off. A device goes when you turn its notifications off, sign out there or delete your account, when a notification can no longer reach it, or when you add more than 10. If you sign in to the same account there again after signing out, its notifications normally come back on.</p>
        <p>You can stop the email about your club at any time: with the link at the end of each one, without signing in, or in your notification settings. Your choice and the list of the ones we sent you stay until you delete your account.</p>
        <h2>Deleting your account</h2>
        <p>Open your profile, then “Danger zone”. This removes your login, profile, photo, predictions, League picks, comments and messages at once. Your name can stay for up to 60 days in notifications that other people already have, such as “Rahim liked your comment”. A moderator’s decision may stay in our log, without your name or text. Questions you asked the AI also stay, because they are not linked to your account.</p>
        <h2>Services we use</h2>
        <p>Supabase holds the accounts and the database, Render runs our server and Vercel serves the website. Fonts, club crests, flags and photos load from Google, football-data.org, Flagpedia (flagcdn.com), TheSportsDB and Wikimedia, which can see your IP address. When you ask a question about a match or a club, the question goes to an AI service, normally Google Gemini, without your name, and we keep the question and its answer so that the next person gets it at once. Notifications for your devices travel through the push service of your browser, such as Google, Apple, Mozilla or Microsoft. Their contents are encrypted, so these services can’t read them, but they can see when we send one and roughly how big it is.</p>
        <p>Brevo sends our emails: the ones about your account, such as for signing up or a new password, and the one about your club. It gets your email address and what is in the email, and it can note when an email is opened and which links in it are used. The pictures in the email about your club load from Supabase and football-data.org when you open it.</p>
        <h2>Cookies and tracking</h2>
        <p>We show no ads, and we don’t track you on this site. Your browser stores what it needs to keep you signed in and to remember settings such as dark mode. It also remembers whether notifications were on or being turned on here, and when we asked you.</p>
        <h2>Contact</h2>
        <p>Write to <MailLink />.</p>
    </LegalPage>
)

export default Privacy
