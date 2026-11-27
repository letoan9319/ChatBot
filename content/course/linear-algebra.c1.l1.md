## Ma trận là gì

Ma trận cỡ $m \times n$ là một bảng số gồm $m$ hàng và $n$ cột:

$$A = (a_{ij})_{m \times n} = \begin{pmatrix} a_{11} & a_{12} & \cdots & a_{1n} \\ a_{21} & a_{22} & \cdots & a_{2n} \\ \vdots & \vdots & \ddots & \vdots \\ a_{m1} & a_{m2} & \cdots & a_{mn} \end{pmatrix}$$

Phần tử $a_{ij}$ nằm ở **hàng $i$, cột $j$**: chỉ số thứ nhất luôn là hàng, chỉ số thứ hai là cột. Ma trận cỡ $m \times n$ có $m \cdot n$ phần tử.

**Ví dụ 1.**

$$A = \begin{pmatrix} 1 & -2 & 0 \\ 4 & 3 & 5 \end{pmatrix}$$

là ma trận cỡ $2 \times 3$, có $a_{12} = -2$ (hàng 1, cột 2) và $a_{23} = 5$ (hàng 2, cột 3).

Hai ma trận **bằng nhau** khi cùng cỡ và mọi phần tử ở cùng vị trí bằng nhau.

## Các loại ma trận thường gặp

- **Ma trận không** $O$: mọi phần tử bằng $0$.
- **Ma trận hàng** cỡ $1 \times n$ và **ma trận cột** cỡ $m \times 1$ (còn gọi là vectơ hàng, vectơ cột).
- **Ma trận vuông** cấp $n$: số hàng bằng số cột. Các phần tử $a_{11}, a_{22}, \ldots, a_{nn}$ tạo thành **đường chéo chính**; tổng của chúng gọi là **vết**, ký hiệu $\operatorname{tr}(A)$.
- **Tam giác trên**: ma trận vuông có $a_{ij} = 0$ khi $i > j$ (mọi phần tử dưới đường chéo chính bằng $0$). **Tam giác dưới**: $a_{ij} = 0$ khi $i < j$.
- **Ma trận chéo**: ma trận vuông có mọi phần tử ngoài đường chéo chính bằng $0$.
- **Ma trận đơn vị** $I_n$: ma trận chéo cấp $n$ có các phần tử trên đường chéo đều bằng $1$.

$$I_3 = \begin{pmatrix} 1 & 0 & 0 \\ 0 & 1 & 0 \\ 0 & 0 & 1 \end{pmatrix}, \qquad U = \begin{pmatrix} 2 & 1 & 7 \\ 0 & -1 & 4 \\ 0 & 0 & 3 \end{pmatrix} \text{ (tam giác trên)}$$

## Ma trận chuyển vị

Chuyển vị của $A$ cỡ $m \times n$ là ma trận $A^T$ cỡ $n \times m$ với $(A^T)_{ij} = a_{ji}$: **hàng của $A$ trở thành cột của $A^T$**.

**Ví dụ 2.** Với ma trận $A$ ở Ví dụ 1:

$$A^T = \begin{pmatrix} 1 & 4 \\ -2 & 3 \\ 0 & 5 \end{pmatrix}.$$

## Ma trận đối xứng và phản xứng

- $A$ **đối xứng** nếu $A^T = A$, tức $a_{ij} = a_{ji}$: các phần tử đối xứng qua đường chéo chính bằng nhau.
- $A$ **phản xứng** nếu $A^T = -A$, tức $a_{ij} = -a_{ji}$; khi đó mọi phần tử trên đường chéo chính bằng $0$.

**Ví dụ 3.** Tìm $x$ để $B = \begin{pmatrix} 1 & x + 1 \\ 3 & 5 \end{pmatrix}$ đối xứng. Cần $b_{12} = b_{21}$, tức $x + 1 = 3$, nên $x = 2$.

## Lỗi thường gặp

- Đọc nhầm chỉ số: $a_{ij}$ là hàng $i$ cột $j$, không phải ngược lại.
- Viết cỡ ma trận thành "cột × hàng". Cỡ luôn là **số hàng × số cột**.
- Nghĩ rằng ma trận chéo phải có mọi phần tử trên đường chéo khác $0$. Phần tử chéo có thể bằng $0$.

## Tóm tắt

- Ma trận $m \times n$ có $m$ hàng, $n$ cột, phần tử $a_{ij}$ ở hàng $i$ cột $j$.
- Ma trận vuông có đường chéo chính, vết, và các dạng đặc biệt: tam giác, chéo, đơn vị.
- Chuyển vị đổi hàng thành cột; đối xứng khi $A^T = A$.

## Câu hỏi kiểm tra

Câu 1: Ma trận cỡ $3 \times 4$ có bao nhiêu phần tử?
A. $7$
B. $3$
C. $4$
D. $12$
Đáp án: D
Giải thích: Số phần tử bằng số hàng nhân số cột: $3 \cdot 4 = 12$.

Câu 2: Cho $A = \begin{pmatrix} 2 & 7 & 1 \\ 0 & -3 & 6 \end{pmatrix}$. Phần tử $a_{21}$ bằng bao nhiêu?
A. $0$
B. $7$
C. $-3$
D. $6$
Đáp án: A
Giải thích: $a_{21}$ nằm ở hàng 2, cột 1, đó là số $0$. Số $7$ là $a_{12}$.

Câu 3: Ma trận $\begin{pmatrix} 1 & 2 \\ 2 & 5 \end{pmatrix}$ thuộc loại nào?
A. Phản xứng
B. Đối xứng
C. Tam giác trên
D. Ma trận đơn vị
Đáp án: B
Giải thích: $a_{12} = a_{21} = 2$ nên $A^T = A$. Ma trận không phản xứng vì đường chéo khác $0$.

Câu 4: Nếu $A$ có cỡ $2 \times 5$ thì $A^T$ có cỡ nào?
A. $2 \times 5$
B. $5 \times 5$
C. $5 \times 2$
D. $2 \times 2$
Đáp án: C
Giải thích: Chuyển vị đổi hàng thành cột, nên cỡ đổi từ $m \times n$ thành $n \times m$.
