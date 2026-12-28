/*
 * Whether CommunityPrompts.jsx still waits for the server's answer about an invitation. The box about notifications waits for it too, so that
 * the two never come one after the other.
 */

let looking = false

export const isLookingForInvitation = () => looking

export const setLookingForInvitation = (now) => {
    looking = now
}
