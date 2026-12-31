const server = window.Capacitor.Plugins.Server
const address = document.querySelector('#address')
const error = document.querySelector('#error')
const form = document.querySelector('form')
address.value = localStorage.getItem('server') || ''

async function connect(settings = false) {
  form.querySelector('button').disabled = true
  error.textContent = ''
  try {
    const result = await server.open({ settings, address: address.value.trim() })
    address.value = result.origin
    localStorage.setItem('server', result.origin)
  } catch (reason) {
    error.textContent = reason.message || '无法连接，请检查服务器地址。'
  } finally {
    form.querySelector('button').disabled = false
  }
}
form.addEventListener('submit', event => {
  event.preventDefault()
  connect()
})
if (address.value) server.shouldResume().then(({resume}) => { if (resume) connect() })

document.querySelector('#settings').addEventListener('click', () => {
  if (form.reportValidity()) connect(true)
})
