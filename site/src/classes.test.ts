import { carClass, raceClasses } from './classes'

test('known_classes_keep_their_short_label_and_colour', () => {
  expect(carClass('Hypercar')).toMatchObject({ id: 'Hypercar', label: 'HY' })
  expect(carClass('Hyper').color).toBe(carClass('Hypercar').color)
  expect(carClass('LMGT3').label).toBe('GT3')
  expect(carClass('LMP2').label).toBe('P2')
  expect(carClass('GTE').label).toBe('GTE')
})

test('any_other_class_is_a_category_of_its_own', () => {
  const elms = carClass('LMP2_ELMS')
  expect(elms).toMatchObject({ id: 'LMP2_ELMS', label: 'LMP2_ELMS' })
  expect(elms.color).not.toBe(carClass('LMP2').color)
  expect(carClass('LMP2_ELMS')).toEqual(elms)
  expect(carClass('  ').label).toBe('?')
})

test('race_classes_listed_fastest_first', () => {
  const field = [
    { class: 'LMGT3', position: 3 },
    { class: 'Hypercar', position: 4 },
    { class: 'LMP2_ELMS', position: 2 },
    { class: 'Hypercar', position: 1 },
    { class: 'Cup', position: null },
  ]
  expect(raceClasses(field).map((c) => c.id)).toEqual(['Hypercar', 'LMP2_ELMS', 'LMGT3', 'Cup'])
})
