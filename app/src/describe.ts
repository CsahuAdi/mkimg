import type { OpenIssue } from './api'
import { formatLabel, KINDS, type ContentKind, type MenuDocument, type Project, type Scene } from './engine'

/** What the owner calls an element: "Hero photo", "Mains list", "Column 1". */
export function nodeName(scene: Scene, menu: MenuDocument, id: string): string {
  const node = scene.nodes[id]
  if (!node) return id
  if (node.type === 'image') return id === 'hero' ? 'Hero photo' : 'Photo'
  if (node.type === 'qr') return 'QR code'
  if (node.type === 'item-list') {
    const section = menu.sections[node.bind.split('/').pop()!]
    const noun = KINDS[menu.kind].item.many
    return section?.untitled ? noun[0]!.toUpperCase() + noun.slice(1) : `${section?.name ?? 'Section'} list`
  }
  if (node.type === 'group') {
    const n = id.match(/(\d+)$/)?.[1]
    return n ? `Column ${n}` : 'Group'
  }
  if (node.type === 'text') {
    const field = node.bind.replace(/^(content|menu):\//, '')
    const block = field.match(/^blocks\/([\w-]+)\//)?.[1]
    if (block && menu.blocks[block]) return blockName(menu.blocks[block])
    return field === 'title' ? (menu.kind === 'menu' ? 'Restaurant name' : 'Business name') : field === 'subtitle' ? 'Tagline' : field.startsWith('notes') ? 'Notes' : 'Text'
  }
  if (node.type === 'stat' || node.type === 'chart' || node.type === 'steps' || node.type === 'table') {
    const block = menu.blocks[node.bind.split('/').pop()!]
    return block ? blockName(block) : 'Figure'
  }
  if (node.type === 'divider') return 'Divider'
  return id === 'band' ? 'Offer band' : 'Shape'
}

/** What the owner calls a poster line. */
export function blockName(block: MenuDocument['blocks'][string]): string {
  if (block.type === 'text') return { headline: 'Headline', kicker: 'Line above the headline', body: 'Text', 'fine-print': 'Fine print' }[block.role]
  if (block.type === 'stat') return `Figure: ${block.value}`
  if (block.type === 'chart') return block.text ? `Chart: ${block.text}` : 'Chart'
  if (block.type === 'steps') return block.text ? `Steps: ${block.text}` : 'Steps'
  if (block.type === 'table') return block.text ? `Table: ${block.text}` : 'Table'
  return { offer: 'Offer', when: 'Date and time', place: 'Place', cta: 'Call to action' }[block.type]
}

/** What the owner calls a layout. */
export const LAYOUT_NAMES: Record<string, string> = {
  'masthead-columns': 'Title across the top, columns below',
  'offset-hero': 'Photo beside the first column',
  'photo-corner': 'Round photo in the corner',
  'text-only': 'Text only, in columns',
  stacked: 'One centred column',
  'post-hero': 'Photo band under the title',
  'post-split': 'Round photo beside the title',
  'poster-type': 'Type only, no photo',
  'poster-band': 'Offer on a colour band',
  'poster-photo': 'Photo under the headline',
}

/** What the owner calls a format, for this kind of design: "A4 menu", "A5 flyer". */
export const formatName = (id: string, kind: ContentKind = 'menu') => formatLabel(kind, id as Parameters<typeof formatLabel>[1])

/** The pill's sentence for one checker issue. */
export function issueText(p: Project, format: string, issue: OpenIssue): string {
  const scene = p.scenes[format]!
  const item = issue.itemId ? p.menu.items[issue.itemId]?.name : undefined
  const node = issue.nodeId ? nodeName(scene, p.menu, issue.nodeId) : 'Something'
  const what = item ?? node
  switch (issue.kind) {
    case 'overflow':
      return `${what} is cut off`
    case 'missing-price':
      return `${what} has no price`
    case 'overlap': {
      const [, verb, other] = issue.detail.match(/^(Covers|Overlaps) "(.+)"$/) ?? []
      const otherName = other ? nodeName(scene, p.menu, other).toLowerCase() : 'another element'
      return `${node} ${verb === 'Covers' ? 'covers' : 'overlaps'} the ${otherName}`
    }
    case 'off-page':
      return `${node} runs off the page`
    case 'outside-margin':
      return `${node} is outside the margin`
    case 'unsafe-area':
      return `${node} is under the app's top or bottom bar`
    case 'small-type':
      return `Text in the ${node.toLowerCase()} is too small to read`
    case 'price-wrapped':
      return `${what}'s price wraps to a new line`
    case 'empty-binding':
      return `${node} has nothing to show`
    case 'qr-too-small':
      return 'The QR code is too small to scan'
    case 'unknown-number':
      return `${node} shows a number that is not in your content`
    case 'chart-misdrawn':
      return `${node} draws a bar at the wrong length`
    case 'dropped-content':
      return `Part of your content is on no page: ${issue.detail}`
    case 'repeated-content':
      return `Part of your content prints twice: ${issue.detail}`
    default:
      return issue.detail
  }
}

/** A short note for a menu row: what is wrong with this dish, and where. */
export function rowNote(p: Project, issues: Record<string, OpenIssue[]>, itemId: string): string | undefined {
  for (const format of p.formats) {
    const hit = issues[format]?.find((i) => i.itemId === itemId)
    if (!hit) continue
    if (hit.kind === 'missing-price') return 'No price found'
    if (hit.kind === 'overflow') return `Cut off on the ${formatName(format, p.menu.kind).toLowerCase()}`
    if (hit.kind === 'price-wrapped') return `Price wraps on the ${formatName(format, p.menu.kind).toLowerCase()}`
    return issueText(p, format, hit)
  }
  return undefined
}
