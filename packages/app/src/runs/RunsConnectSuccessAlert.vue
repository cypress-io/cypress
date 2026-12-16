<template>
  <Alert
    v-model="showAlert"
    status="success"
    class="mb-[24px]"
    dismissible
    title="This project is now connected to Cypress Cloud!"
  >
    <p class="flex px-[16px] pt-[16px] leading-[24px] md:items-center">
      <IconArrowRight
        stroke-color="jade-500"
        class="shrink-0 mr-[8px] inline align-middle mt-[4px] md:mt-0"
      />
      <span>
        We automatically added the <span class="font-normal text-jade-600">projectId</span> to your <span class="font-normal text-jade-600">{{ configFilePath }}</span> file.
      </span>
    </p>
    <p class="flex px-[16px] pt-[16px] pb-[16px] leading-[24px] md:items-center">
      <IconArrowRight
        stroke-color="jade-500"
        class="shrink-0 mr-[8px] inline align-middle mt-[4px] md:mt-0"
      />
      <span>
        Please ensure that your <span class="font-normal text-jade-600">{{ configFilePath }}</span> file is checked into source control.
      </span>
    </p>
  </Alert>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue'
import { whenever } from '@vueuse/core'
import { gql } from '@urql/vue'
import Alert from '@cy/components/Alert.vue'
import { IconArrowRight } from '@cypress-design/vue-icon'
import type { RunsConnectSuccessAlertFragment } from '../generated/graphql'

gql`
fragment RunsConnectSuccessAlert on CurrentProject {
  id
  projectId
  configFileAbsolutePath
  projectRoot
}`

const props = defineProps<{
  gql: RunsConnectSuccessAlertFragment
}>()

const showAlert = ref(true)

const projectId = computed(() => props.gql.projectId)
const configFilePath = computed(() => props.gql.configFileAbsolutePath?.replace(props.gql.projectRoot, '').replace(/^\//, ''))

whenever(projectId, () => {
  showAlert.value = true
})

</script>
