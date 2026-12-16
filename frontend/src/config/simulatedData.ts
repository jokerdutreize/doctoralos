/**
 * Synthetic (seeded-random) clinical data from utils/wltAdapters.ts is shown
 * only when VITE_ENABLE_SIMULATED_DATA=true at build time (demos). It is off by
 * default and must stay off in any deployment that holds real patients.
 */
export const SIMULATED_DATA_ENABLED = import.meta.env.VITE_ENABLE_SIMULATED_DATA === 'true'
