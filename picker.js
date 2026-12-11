
    const deviceList = document.getElementById('list')
    const hint = document.getElementById('hint')
    const cancelButton = document.getElementById('cancel')
    let hasDevices = false

    function prefersLamp(device) {
      return device.name.toUpperCase().startsWith('MELK-')
    }

    function updateHint() {
      const messageKey = hasDevices ? 'picker.pickHint' : 'picker.rangeHint'
      hint.textContent = i18n.t(messageKey)
    }

    function createDeviceButton(device) {
      const button = document.createElement('button')
      const name = document.createElement('span')
      const identifier = document.createElement('small')

      button.type = 'button'
      button.dataset.deviceId = device.id
      name.textContent = device.name || i18n.t('picker.unnamed')
      name.dataset.unnamed = String(!device.name)
      identifier.textContent = device.id
      button.append(name, identifier)
      button.addEventListener('click', () => api.choose(device.id))

      return button
    }

    function renderDevices(devices) {
      const scrollTop = deviceList.scrollTop
      const focusedDeviceId = document.activeElement
        && document.activeElement.closest
        && document.activeElement.closest('button[data-device-id]')
        ? document.activeElement.closest('button[data-device-id]').dataset.deviceId
        : null
      const listTop = deviceList.getBoundingClientRect().top
      const visibleDevice = [...deviceList.querySelectorAll('button[data-device-id]')].find((button) => (
        button.getBoundingClientRect().bottom > listTop
      ))
      const anchorDeviceId = visibleDevice?.dataset.deviceId
      const anchorOffset = visibleDevice
        ? visibleDevice.getBoundingClientRect().top - listTop
        : 0
      hasDevices = devices.length > 0
      const orderedDevices = [...devices].sort((first, second) =>
        Number(prefersLamp(second)) - Number(prefersLamp(first)) ||
        Number(Boolean(second.name)) - Number(Boolean(first.name))
      )
      deviceList.replaceChildren()

      orderedDevices.forEach((device) => {
        deviceList.appendChild(createDeviceButton(device))
      })

      if (!hasDevices) {
        const emptyMessage = document.createElement('div')
        emptyMessage.className = 'empty'
        emptyMessage.textContent = i18n.t('picker.searching')
        deviceList.appendChild(emptyMessage)
      }

      const anchoredDevice = anchorDeviceId
        && [...deviceList.querySelectorAll('button[data-device-id]')].find(
          (button) => button.dataset.deviceId === anchorDeviceId
        )
      deviceList.scrollTop = anchoredDevice
        ? scrollTop + anchoredDevice.getBoundingClientRect().top
          - deviceList.getBoundingClientRect().top - anchorOffset
        : scrollTop
      if (focusedDeviceId) {
        const focusedButton = [...deviceList.querySelectorAll('button[data-device-id]')].find(
          (button) => button.dataset.deviceId === focusedDeviceId
        )
        if (focusedButton) focusedButton.focus()
        else deviceList.focus()
      }
      updateHint()
    }

    function updateDeviceNames() {
      deviceList.querySelectorAll('button span[data-unnamed="true"]').forEach((name) => {
        name.textContent = i18n.t('picker.unnamed')
      })

      const emptyMessage = deviceList.querySelector('.empty')
      if (emptyMessage) {
        emptyMessage.textContent = i18n.t('picker.searching')
      }
    }

    deviceList.addEventListener('keydown', (event) => {
      const buttons = [...deviceList.querySelectorAll('button[data-device-id]')]
      if (!buttons.length) return
      const currentIndex = buttons.indexOf(document.activeElement)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const direction = event.key === 'ArrowDown' ? 1 : -1
        const nextIndex = currentIndex < 0
          ? (direction > 0 ? 0 : buttons.length - 1)
          : (currentIndex + direction + buttons.length) % buttons.length
        buttons[nextIndex].focus()
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        buttons[event.key === 'Home' ? 0 : buttons.length - 1].focus()
      } else if (event.key === 'Enter' && currentIndex < 0) {
        event.preventDefault()
        api.choose(buttons[0].dataset.deviceId)
      }
    })
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        api.choose('')
      }
    })

    api.onDevices(renderDevices)
    deviceList.focus()
    cancelButton.addEventListener('click', () => api.choose(''))
    document.addEventListener('languagechange', () => {
      updateHint()
      updateDeviceNames()
    })
    