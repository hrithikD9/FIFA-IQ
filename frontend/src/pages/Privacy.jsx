import React from 'react'
import LegalPage, { MailLink } from '../components/LegalPage'

const Privacy = () => (
    <LegalPage title="Privacy policy" updated="28 December 2026">
        <p>FIFA-IQ is a free final-year project by students of North East University Bangladesh. This page says what we keep about you, who can see it and how to delete it.</p>
        <h2>What we keep</h2>
        <ul>
            <li><strong>Your account.</strong> Your name and email address, and a photo if you add one. If you sign in with Google, Google gives us your name, email address and profile picture. We can’t see your password.</li>
            <li><strong>What you choose.</strong> Your favourite club, national team and players, and your notification settings.</li>
            <li><strong>What you do.</strong> Saved predictions, League picks, comments, Community messages, likes, reactions and reports.</li>
        </ul>
        <h2>Who can see it</h2>
        <p>Signed-in users can see your name, photo, when you joined, your favourite club and national team, your League results and your comments. People in a Community room can see what you write there. Other users never see your email address. The site’s admins can see it, and the predictions you save.</p>
        <h2>How long we keep it</h2>
        <p>Community messages are deleted after 30 days, and match rooms 24 hours after the match. Notifications go after 60 days. Everything else stays until you delete it or your account.</p>
        <h2>Deleting your account</h2>
        <p>Open your profile, then “Danger zone”. This removes your login, profile, photo, predictions, League picks, comments and messages at once. A moderator’s decision may stay in our log, without your name or text.</p>
        <h2>Services we use</h2>
        <p>Supabase holds the accounts and the database, Render runs our server and Vercel serves the website. Fonts, club crests and photos load from Google, football-data.org, TheSportsDB and Wikimedia, which can see your IP address. When you ask a question about a match or a club, the question goes to an AI service without your name, and we keep the question and its answer so that the next person gets it at once.</p>
        <h2>Cookies and tracking</h2>
        <p>No ads and no tracking. Your browser stores what it needs to keep you signed in and to remember settings such as dark mode.</p>
        <h2>Contact</h2>
        <p>Write to <MailLink />.</p>
    </LegalPage>
)

export default Privacy
