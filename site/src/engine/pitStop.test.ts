import type { PitStopTimes } from '../protocol'
import { stopSeconds, tyreChange, tyresUsed } from './pitStop'

// Times read in LMU (GT3, RepairAndRefuel pitStopTimes).
const T: PitStopTimes = {
  fuel_fill_lps: 3.4, fuel_insert_s: 1, fuel_remove_s: 1, fuel_concurrent: true,
  ve_fill_pct_s: 2.5, ve_insert_s: null, ve_remove_s: null, ve_concurrent: true,
  four_tyres_s: 12, two_tyres_s: 4.5, tyres_concurrent: false,
  driver_change_s: 25, driver_concurrent: true,
}

describe('stopSeconds', () => {
  it('fuel_and_energy_run_together', () => {
    expect(stopSeconds(T, { fuelL: 10.8, vePct: 10.3, tyres: 0, driverChange: false })).toBeCloseTo(Math.max(1 + 10.8 / 3.4 + 1, 10.3 / 2.5), 2)
  })

  it('tyres_add_after_concurrent_work', () => {
    expect(stopSeconds(T, { fuelL: 34, vePct: 0, tyres: 4, driverChange: false })).toBeCloseTo(24, 6)
  })

  it('driver_change_is_concurrent', () => {
    expect(stopSeconds(T, { fuelL: 0, vePct: 0, tyres: 0, driverChange: true })).toBe(25)
  })

  it('no_fuel_no_energy_only_tyres', () => {
    expect(stopSeconds(T, { fuelL: 0, vePct: 0, tyres: 2, driverChange: false })).toBe(4.5)
  })

  it('missing_rate_skips_the_operation', () => {
    expect(stopSeconds({ ...T, fuel_fill_lps: null }, { fuelL: 10, vePct: 0, tyres: 0, driverChange: false })).toBe(0)
  })
})

describe('tyres', () => {
  it('tyre_change_values', () => {
    expect(tyreChange('4')).toBe(4)
    expect(tyreChange('2')).toBe(2)
    expect(tyreChange('0')).toBe(0)
    expect(tyreChange('AUTO')).toBe(4)
    expect(tyreChange(undefined)).toBe(4)
    expect(tyresUsed([{ id: 0 }, { id: 1 }, { id: 2, tyres: '2' }])).toBe(6)
  })
})
