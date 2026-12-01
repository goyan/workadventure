// One group of the scenarios of the water of a whole map, to the bit (libs/map-editor/tests/helpers/WaterFingerprintsScenarios.ts):
// the test lives in libs/map-editor, and runs from here because the checks of a pull request run the tests of play only,
// one file per group so that they run side by side.
import { describeWaterWithWasmOnBands } from "../../../../../../libs/map-editor/tests/helpers/WaterFingerprintsScenarios";

describeWaterWithWasmOnBands();
