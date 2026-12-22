import { clientFromBridge } from './api';
import { mount } from './app/mount';

const { bridge } = window;
if (!bridge) throw new Error("The preload script didn't run.");
mount(clientFromBridge(bridge));
