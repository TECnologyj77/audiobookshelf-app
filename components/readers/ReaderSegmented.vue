<template>
  <div class="inline-flex rounded-full p-0.5 flex-none" :style="{ backgroundColor: palette.track }" role="radiogroup">
    <button
      v-for="item in items"
      :key="String(item.value)"
      type="button"
      role="radio"
      :aria-checked="item.value === value"
      :aria-label="item.text || item.icon"
      class="px-3 h-8 rounded-full text-xs inline-flex items-center justify-center min-w-[2.5rem] transition-colors"
      :style="item.value === value ? { backgroundColor: palette.accent, color: palette.onAccent } : {}"
      @click.stop="$emit('input', item.value)"
    >
      <span v-if="item.icon" class="material-symbols text-lg">{{ item.icon }}</span>
      <span v-else>{{ item.text }}</span>
    </button>
  </div>
</template>

<script>
export default {
  props: {
    value: [String, Number, Boolean],
    items: {
      type: Array,
      default: () => []
    },
    palette: {
      type: Object,
      default: () => ({})
    }
  }
}
</script>
