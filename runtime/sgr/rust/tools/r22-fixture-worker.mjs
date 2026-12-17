// Test-only actual Web Worker; never included in deployable runtime assets.
import {installEndpoint} from '../browser/worker-endpoint.mjs';
import {makeFixture} from '../browser/worker-fixture.mjs';
installEndpoint(self,async epoch=>makeFixture(epoch));
