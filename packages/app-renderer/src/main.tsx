import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import { installGlobalStyles } from './ui/global-styles.js'

installGlobalStyles()

const el = document.getElementById('root')
if (el !== null) createRoot(el).render(<App />)
