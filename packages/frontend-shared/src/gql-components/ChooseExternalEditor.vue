<template>
  <div class="flex items-center">
    <!-- @vue-expect-error -->
    <Select
      :model-value="selectedEditor"
      :options="editorOptions"
      item-value="name"
      item-key="id"
      :label-id="labelId"
      placeholder="Choose your editor..."
      class="w-[400px]"
      data-cy="selectEditor"
      @update:model-value="updateEditor"
    >
      <template #input-prefix="{ value }">
        <Icon
          v-if="value"
          :icon="icons[value.id] ?? Terminal"
          class="text-md text-gray-500"
          icon-class="icon-dark-gray-500"
        />
        <i-cy-terminal_x16
          v-else
          class="text-md icon-dark-gray-500"
        />
      </template>
      <template #item-prefix="{ value }">
        <Icon
          :icon="value.icon"
          class="text-md"
        />
      </template>
    </Select>
  </div>
  <!-- eslint-disable vue/multiline-html-element-content-newline -- line breaks inside the paragraph would add spaces around its text -->
  <p
    class="mt-[8px] max-w-[400px] text-sm text-gray-600"
    data-cy="launch-editor-hint"
  >Editor not listed? Set <ExternalLink :href="launchEditorHintLink">
    <code class="font-medium">LAUNCH_EDITOR</code>
  </ExternalLink> and restart.</p>
  <!-- eslint-enable vue/multiline-html-element-content-newline -->
</template>

<script lang="ts" setup>
import type { Component } from 'vue'
import { ref, computed } from 'vue'
import Icon from '@cy/components/Icon.vue'
import Select from '@cy/components/Select.vue'
import ExternalLink from './ExternalLink.vue'
import Cursor from '~icons/logos/cursor'
import VSCode from '~icons/logos/visual-studio-code'
import Atom from '~icons/logos/atom-icon'
import Webstorm from '~icons/logos/webstorm'
import Vim from '~icons/logos/vim'
import Sublime from '~icons/logos/sublimetext-icon'
import Computer from '~icons/mdi/computer'
import Emacs from '~icons/logos/emacs'
import Terminal from '~icons/cy/terminal_x16.svg'
import { IconTechnologyCodeEditor } from '@cypress-design/vue-icon'
import { gql } from '@urql/core'
import type { ChooseExternalEditorFragment } from '../generated/graphql'
import { getUrlWithParams } from '../utils/getUrlWithParams'

const launchEditorHintLink = getUrlWithParams({
  url: 'https://on.cypress.io/file-opener-preference',
  params: {
    utm_medium: 'Choose External Editor',
    utm_content: 'Launch Editor Hint',
  },
})

const icons: Record<string, Component> = {
  'code': VSCode,
  'cursor': Cursor,
  'webstorm': Webstorm,
  'atom': Atom,
  'sublimetext': Sublime,
  'sublimetext2': Sublime,
  'sublimetextdev': Sublime,
  'vim': Vim,
  'emacs': Emacs,
  'finder': Computer,
  'computer': Computer,
  'File Explorer': Computer,
  'File System': Computer,
  'launch-editor': IconTechnologyCodeEditor,
}

const editorOptions = computed(() => {
  return props.gql.localSettings.availableEditors?.map((x) => ({ ...x, icon: icons[x.id] ?? Terminal })) || []
})

gql`
fragment ChooseExternalEditor on Query {
  localSettings {
    availableEditors {
      id
      name
      binary
    }

    preferences {
      preferredEditorBinary
    }
  }
}`

const props = defineProps<{
  gql: ChooseExternalEditorFragment
  labelId: string
}>()

type Editor = ChooseExternalEditorFragment['localSettings']['availableEditors'][number]

const selectedEditor = ref<Editor | undefined>(props.gql.localSettings.availableEditors.find((editor) => {
  return editor.binary && editor.binary === props.gql.localSettings.preferences.preferredEditorBinary
}))

const emit = defineEmits<{
  (e: 'choseEditor', binary: string | null): void
}>()

const updateEditor = (editor: Editor) => {
  selectedEditor.value = editor

  emit('choseEditor', editor.binary)
}
</script>
