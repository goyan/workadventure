import {
    describeWaterAlone,
    describeWaterInSharedMemory,
    describeWaterOnBands,
    describeWaterWithWasm,
    describeWaterWithWasmOnBands,
} from "./helpers/WaterFingerprintsScenarios";

// Every group of scenarios, in one file: the way to record them again (see WaterFingerprintsScenarios.ts). The checks
// of a pull request run the groups one file each, from play/tests/front/Phaser/Game/Terrain/WaterFingerprints*.test.ts.
describeWaterAlone();
describeWaterInSharedMemory();
describeWaterOnBands();
describeWaterWithWasm();
describeWaterWithWasmOnBands();
