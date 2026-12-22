import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import '@fontsource/bagel-fat-one/latin-400.css'
import '@fontsource/gochi-hand/latin-400.css'
import '@fontsource-variable/karla/wght.css'
import './styles.css'
import { App } from './App'
import { AuthProvider } from './auth'

// Fetch the handwriting font up front, so notes that arrive later appear in it at once.
void document.fonts.load("1em 'Gochi Hand'")

// Addresses look like /#/notes because GitHub Pages cannot serve /notes on refresh.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
  </StrictMode>,
)
