import {createDiscoveryProvider} from './discovery-common.js';
export function createAmazonEuJpPlugin(){return {id:'amazon-eu-jp',discoveryProviders:['uk','de','fr','it','es','jp'].map(id=>createDiscoveryProvider('amazon_'+id))};}
