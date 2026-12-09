import '@fontsource/londrina-solid/400.css'
import '@fontsource/londrina-solid/900.css'
import '@fontsource/vt323/400.css'
import './styles.css'
import { buildBanner } from './banner'
import { initXray } from './xray'
import { initWalletMenu } from './wallet'
import { startLive } from './live'
import { initWall } from './wall'
import { initXmox } from './xmox'
import { initWiring } from './wiring'

buildBanner()
initXray()
initWalletMenu()
startLive()
initWall()
void initXmox()
initWiring()
