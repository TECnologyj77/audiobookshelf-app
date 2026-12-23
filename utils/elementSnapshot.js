/**
 * Static snapshot of the visible page of a canvas or image based reader (PDF, comics) for PageFlipper.
 * Copies every canvas/img element in place into an overlay inside `host`, so the live view can change underneath.
 *
 * @param {HTMLElement} host positioned element the flipper animates in
 * @param {Array<HTMLElement>} elements canvas or img elements showing the current page
 * @param {string} background color behind the page
 * @returns {{el: HTMLElement, release: Function}|null}
 */
export function snapshotElements(host, elements, background) {
  if (!host) return null
  const hostRect = host.getBoundingClientRect()
  if (!hostRect.width || !hostRect.height) return null
  const container = document.createElement('div')
  container.style.cssText = `position:absolute;left:0;top:0;width:${hostRect.width}px;height:${hostRect.height}px;overflow:hidden;pointer-events:none;background:${background || 'transparent'};`

  let copied = 0
  for (const el of elements) {
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    let copy = null
    if (el.tagName === 'CANVAS') {
      copy = document.createElement('canvas')
      copy.width = el.width
      copy.height = el.height
      try {
        copy.getContext('2d').drawImage(el, 0, 0)
      } catch (error) {
        continue
      }
    } else if (el.tagName === 'IMG') {
      if (!el.complete || !el.naturalWidth) continue
      copy = el.cloneNode(false)
      copy.removeAttribute('class')
      copy.style.objectFit = getComputedStyle(el).objectFit
      copy.style.objectPosition = getComputedStyle(el).objectPosition
    } else {
      continue
    }
    const computed = getComputedStyle(el)
    copy.style.position = 'absolute'
    copy.style.left = `${rect.left - hostRect.left}px`
    copy.style.top = `${rect.top - hostRect.top}px`
    copy.style.width = `${rect.width}px`
    copy.style.height = `${rect.height}px`
    copy.style.margin = '0'
    copy.style.background = computed.backgroundColor
    copy.style.boxShadow = computed.boxShadow
    container.appendChild(copy)
    copied++
  }
  if (!copied) return null
  host.appendChild(container)
  return {
    el: container,
    release: () => container.remove()
  }
}

/** Resolve when the event fires on the emitter (Vue component) or after timeout */
export function waitForEvent(vm, event, timeout = 1200) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      vm?.$off?.(event, finish)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, timeout)
    vm?.$once?.(event, finish)
  })
}

/** Resolve once an img element has decoded its current source */
export async function imageReady(img, timeout = 1500) {
  if (!img) return
  if (img.decode) {
    await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, timeout))])
  }
}
