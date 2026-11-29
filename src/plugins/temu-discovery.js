import {createDiscoveryProvider} from './discovery-common.js';
export function createTemuDiscoveryPlugin(){return {id:'temu-discovery',discoveryProviders:[createDiscoveryProvider('temu')]};}
