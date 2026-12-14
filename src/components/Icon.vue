<script setup lang="ts">
const paths = {
  tag: 'M3 4h8l10 10-7 7L3 10Z M7 7h.5v.5H7Z',
  history: 'M3 5v5h5 M3.4 10a9 9 0 1 1 2 8 M12 7v5l3 2',
  run: 'M6 4l13 8-13 8Z',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l3 2',
  settings: 'M4 8h5m4 0h7M4 16h9m4 0h3M11 6a2 2 0 1 0 .01 0M15 14a2 2 0 1 0 .01 0',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  tail: 'M2 12h4l4-9 4 18 4-9h4',
  sort: 'M4 6h10M4 11h7m-7 5h4m9-10v13m-3-3 3 3 3-3',
  copy: 'M8 8h12v12H8z M4 16V4h12',
  star: 'M12 3l3 6 6 .9-4.5 4.5 1 6.5-5.5-3-5.5 3 1-6.5L3 10l6-.9Z',
  close: 'M6 6l12 12M18 6L6 18',
  pause: 'M8 5v14M16 5v14',
  stop: 'M5 5h14v14H5z',
  back: 'M9 5l-6 6 6 6M3 11h12a5 5 0 1 1 0 10h-3',
  context: 'M5 4h14M5 20h14M3 9h18v6H3z',
  trace: 'M6 8v8m3-10h6m3 3v6M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z',
  filter: 'M3 5h18l-7 8v6l-4 2v-8Z',
};
defineProps<{ name: keyof typeof paths }>();
</script>

<template>
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" :fill="name === 'run' || name === 'stop' ? 'currentColor' : 'none'">
    <path :d="paths[name]" />
  </svg>
</template>

<style scoped>
svg { flex: none; vertical-align: middle; }
</style>
