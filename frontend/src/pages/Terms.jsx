import React from 'react'
import { Link } from 'react-router-dom'
import LegalPage, { MailLink } from '../components/LegalPage'

const Terms = () => (
    <LegalPage title="Terms and Conditions" updated="28 December 2026">
        <p>These are the rules for using FIFA-IQ. By creating an account or using the site you agree to them. The <Link to="/privacy">Privacy policy</Link> says what we keep about you.</p>
        <h2>What FIFA-IQ is</h2>
        <p>A free student project, not a company. It can be slow, wrong or offline, and live scores are delayed. FIFA-IQ is not connected with FIFA or with any club or league. Names and crests belong to their owners.</p>
        <h2>Predictions are estimates</h2>
        <p>The model is often wrong. Don’t use it for betting. The Fan vs AI League is played for points only, never for money.</p>
        <h2>Your account</h2>
        <p>You must be at least 14 years old. Use your own name or a nickname, keep your password to yourself, and don’t pretend to be someone else. You are responsible for what is done from your account.</p>
        <h2>Using the site fairly</h2>
        <p>Don’t try to break into FIFA-IQ or other people’s accounts, overload it, or copy its data in bulk with a program.</p>
        <h2>Comments and Community</h2>
        <p>Disagree about football as much as you like. These are not allowed:</p>
        <ul>
            <li>insults, threats, hate or harassment</li>
            <li>sexual or violent content</li>
            <li>spam, scams and betting links</li>
            <li>other people’s private information</li>
        </ul>
        <p>Anything reported by three people is hidden until a moderator has looked at it. Moderators can remove what you write and stop you from writing for a time.</p>
        <h2>What you write</h2>
        <p>It stays yours. You let us show it on FIFA-IQ until you delete it.</p>
        <h2>Leaving, or being removed</h2>
        <p>You can delete your account at any time in your profile, under “Danger zone”. We can close an account that breaks these rules badly or again and again.</p>
        <h2>No guarantee</h2>
        <p>We built FIFA-IQ with care, but it comes as it is. We can’t promise that every score, fact or prediction is right, or that the site will always be there. As far as the law allows, we are not responsible for losses that come from relying on it.</p>
        <h2>Changes</h2>
        <p>If these terms change in a way that matters, we’ll say so on the site first.</p>
        <h2>Contact</h2>
        <p>Write to <MailLink />.</p>
    </LegalPage>
)

export default Terms
