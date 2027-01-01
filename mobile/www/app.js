const server = window.Capacitor.Plugins.Server
const address = document.querySelector('#address')
const error = document.querySelector('#error')
const form = document.querySelector('form')
server.current().then(({origin, adding}) => {
  if (!adding && !address.value) address.value = origin
})

async function connect() {
  const button = form.querySelector('button')
  if (button.disabled) return
  button.disabled = address.readOnly = true
  button.textContent = '连接中…'
  error.textContent = ''
  try {
    const result = await server.open({ address: address.value.trim() })
    address.value = result.origin
  } catch (reason) {
    error.textContent = reason.message || '无法连接，请检查服务器地址。'
  } finally {
    button.disabled = address.readOnly = false
    button.textContent = '连接'
  }
}
form.addEventListener('submit', event => {
  event.preventDefault()
  connect()
})
