<script setup lang="ts">
import { ref } from 'vue';
import type { NamedQuery } from '../logFields';
import type { Messages } from '../i18n';
import Icon from './Icon.vue';

const props = defineProps<{ t: Messages; history: string[]; favorites: NamedQuery[]; query: string; temporary: boolean }>();
const emit = defineEmits<{ select: [query: string]; update: [items: NamedQuery[]] }>();
const name = ref('');
const favoritesTab = ref(false);
const duplicate = () => props.favorites.some(item => item.name === name.value.trim());
function save() {
  if (!name.value.trim() || !props.query.trim() || duplicate()) return;
  emit('update', [{ name: name.value.trim(), query: props.query.trim() }, ...props.favorites]);
  name.value = '';
  favoritesTab.value = true;
}
</script>

<template>
  <div class="library popover">
    <div class="switch">
      <button type="button" :aria-pressed="!favoritesTab" @click="favoritesTab = false">{{ t.history }}</button>
      <button type="button" :aria-pressed="favoritesTab" @click="favoritesTab = true"><Icon name="star" /> {{ t.saved }}</button>
    </div>
    <form @submit.prevent="save">
      <input v-model="name" maxlength="80" :placeholder="t.queryName" :aria-label="t.queryName" />
      <button type="submit" class="btn small" :disabled="!name.trim() || !query.trim() || duplicate()">{{ t.saveQuery }}</button>
    </form>
    <p v-if="duplicate()" class="warn">{{ t.duplicate }}</p>
    <p v-if="temporary" class="warn">{{ t.sessionOnly }}</p>
    <div class="items">
      <template v-if="favoritesTab">
        <div v-for="item in favorites" :key="item.name" class="item">
          <button type="button" class="select" @click="emit('select', item.query)">
            <strong>{{ item.name }}</strong><code>{{ item.query }}</code>
          </button>
          <button type="button" class="remove" :aria-label="t.remove + ' ' + item.name" :title="t.remove"
            @click="emit('update', favorites.filter(other => other.name !== item.name))"><Icon name="close" /></button>
        </div>
        <p v-if="!favorites.length">{{ t.noSaved }}</p>
      </template>
      <template v-else>
        <button v-for="item in history" :key="item" class="select" type="button" @click="emit('select', item)"><code>{{ item }}</code></button>
        <p v-if="!history.length">{{ t.noHistory }}</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.library { width: min(410px, 90vw); }
form, .item { display: flex; gap: 6px; align-items: center; }
form { margin: 10px 0; flex-wrap: wrap; }
input { flex: 1; min-width: 85px; font: inherit; padding: 5px 8px; color: var(--fg); background: var(--input-bg); border: 1px solid var(--border); border-radius: 5px; }
.items { max-height: min(300px, 45vh); overflow: auto; }
.select, .remove { cursor: pointer; border: 0; font: inherit; color: var(--fg); border-radius: 5px; background: none; padding: 7px; text-align: left; }
.select { width: 100%; min-width: 0; display: block; overflow-wrap: anywhere; }
code { font: 12px/1.55 var(--mono); white-space: pre-wrap; }
strong { display: block; margin-bottom: 3px; color: var(--label); }
.select:hover, .remove:hover { background: var(--hover); }
.remove:hover { color: var(--danger); }
p { font-size: 12px; color: var(--muted); }
.warn { color: var(--level-warn); }
</style>
