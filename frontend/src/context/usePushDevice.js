import { createContext, useContext } from 'react'

export const PushDeviceContextObject = createContext(null)

// Signed out, or in isolated tests.
const UNAVAILABLE = { support: 'unsupported', info: null, error: null, id: null, active: false, settled: false, turning: false, load: async () => null, turnOn: async () => false, turnOnAndSay: async () => {}, turnOff: async () => {}, remove: async () => {}, offer: async () => {} }

export const usePushDevice = () => useContext(PushDeviceContextObject) ?? UNAVAILABLE
