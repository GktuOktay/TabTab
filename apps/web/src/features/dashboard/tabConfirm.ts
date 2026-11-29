/** Oturum boyunca "Tab ile cevap gönderilecek" onayı verildi mi (sayfa yenilenince yeniden sorulur). */
let sessionConfirmed = false
export const isTabConfirmed = () => sessionConfirmed
export const markTabConfirmed = () => {
  sessionConfirmed = true
}
export const resetTabConfirm = () => {
  sessionConfirmed = false
}
