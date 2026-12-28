import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import MangaSourcePicker from '../components/MangaSourcePicker.vue'
import { sourceOptions } from '../lib/sources'
import { mangaRepository, mangaSource } from './fixtures'

const options = sourceOptions([
  mangaRepository({
    sources: [
      mangaSource({ id: '1', name: 'Alpha' }),
      mangaSource({ id: '2', name: 'Beta', nsfw: true }),
      mangaSource({ id: '3', name: 'Gamma', lang: 'fr' }),
    ],
  }),
  mangaRepository({ id: 2, name: 'Extra', sources: [mangaSource({ id: '4', name: 'Delta' })] }),
])

function picker(props: Partial<{ options: typeof options; selectedKey: string | null }> = {}) {
  const wrapper = mount(MangaSourcePicker, { props: { options, selectedKey: null, ...props }, attachTo: document.body })
  const input = wrapper.get('input')
  return {
    wrapper,
    input,
    names: () => wrapper.findAll('[data-testid="manga-source-option"]').map((option) => option.get('span').text()),
    active: () => {
      const id = input.attributes('aria-activedescendant')
      return id ? document.getElementById(id)?.querySelector('span')?.textContent : null
    },
    chosen: () => wrapper.emitted<[{ source: { name: string } }]>('select')?.map(([option]) => option.source.name) ?? [],
  }
}

enableAutoUnmount(afterEach)

describe('MangaSourcePicker', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('groups sources by repository and labels adult ones and their languages', () => {
    const { wrapper, names } = picker()
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
    expect(
      wrapper.findAll('[role="group"]').map((group) => document.getElementById(group.attributes('aria-labelledby')!)?.textContent?.trim()),
    ).toEqual(['Main', 'Extra'])
    const rows = wrapper.findAll('[data-testid="manga-source-option"]')
    expect(rows.map((row) => row.text().includes('Adult source'))).toEqual([false, true, false, false])
    expect(rows[2]!.text()).toContain('French')
  })

  it('is driven from the search box: arrows move, stop at the ends, and Enter chooses', async () => {
    const { input, active, chosen } = picker()
    expect(active()).toBeNull()
    await input.trigger('keydown', { key: 'Enter' })
    expect(chosen()).toEqual([])
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(active()).toBe('Alpha')
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(active()).toBe('Alpha')
    for (let press = 0; press < 6; press++) await input.trigger('keydown', { key: 'ArrowDown' })
    expect(active()).toBe('Delta')
    await input.trigger('keydown', { key: 'Enter' })
    expect(chosen()).toEqual(['Delta'])
  })

  it('starts from the source in use', async () => {
    const { wrapper, input, active } = picker({ selectedKey: options[1]!.key })
    expect(wrapper.findAll('[aria-selected="true"]')).toHaveLength(1)
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(active()).toBe('Gamma')
  })

  it('points at the best match while typing, and leaves Enter alone during composition', async () => {
    const { input, names, active, chosen } = picker()
    await input.setValue('french')
    expect(names()).toEqual(['Gamma'])
    expect(active()).toBe('Gamma')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(chosen()).toEqual([])
    await input.trigger('keydown', { key: 'Enter' })
    expect(chosen()).toEqual(['Gamma'])
  })

  it('narrows by language and says when nothing matches', async () => {
    const { wrapper, input, names } = picker()
    await wrapper.get('[data-testid="manga-source-language"]').setValue('fr')
    expect(names()).toEqual(['Gamma'])
    await input.setValue('alpha')
    expect(names()).toEqual([])
    expect(wrapper.get('[role="status"]').text()).toBe('No sources match.')
  })

  it('draws a long list in part, says how much is left, and still finds the rest', async () => {
    const many = sourceOptions([
      mangaRepository({ sources: Array.from({ length: 130 }, (_, index) => mangaSource({ id: String(index), name: `Source ${1000 + index}` })) }),
    ])
    const { wrapper, input, names } = picker({ options: many })
    expect(names()).toHaveLength(100)
    expect(wrapper.text()).toContain('30 more sources')
    expect(wrapper.find('[data-testid="manga-source-language"]').exists()).toBe(false)
    await input.setValue('1129')
    expect(names()).toEqual(['Source 1129'])
  })
})
