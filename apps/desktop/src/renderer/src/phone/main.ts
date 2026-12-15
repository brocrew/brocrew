import { createApp } from 'vue'
import '../assets/base.css'
import { phoneZone } from '../client-provider/phone'
import { keepTheMacZone } from '../lib/local-zone'
import PhoneBrowser from './PhoneBrowser.vue'

void keepTheMacZone(phoneZone).then(() => createApp(PhoneBrowser).mount('#app'))
