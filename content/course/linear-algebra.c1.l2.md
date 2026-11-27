## Cộng ma trận và nhân với một số

Với hai ma trận **cùng cỡ** $A = (a_{ij})$ và $B = (b_{ij})$, và số thực $k$:

$$A + B = (a_{ij} + b_{ij}), \qquad kA = (k\,a_{ij}).$$

Phép cộng có tính giao hoán $A + B = B + A$, kết hợp, có phần tử không $O$, và $A + (-A) = O$. Phép nhân với số phân phối: $k(A + B) = kA + kB$.

## Nhân hai ma trận

Tích $AB$ chỉ xác định khi **số cột của $A$ bằng số hàng của $B$**:

$$A_{m \times n} \cdot B_{n \times p} = C_{m \times p}, \qquad c_{ij} = \sum_{k=1}^{n} a_{ik} b_{kj}.$$

Phần tử $c_{ij}$ là tích vô hướng của **hàng $i$ của $A$** với **cột $j$ của $B$**.

**Ví dụ 1.** Cho $A = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}$, $B = \begin{pmatrix} 0 & 1 \\ 5 & -1 \end{pmatrix}$.

$$AB = \begin{pmatrix} 1 \cdot 0 + 2 \cdot 5 & 1 \cdot 1 + 2 \cdot (-1) \\ 3 \cdot 0 + 4 \cdot 5 & 3 \cdot 1 + 4 \cdot (-1) \end{pmatrix} = \begin{pmatrix} 10 & -1 \\ 20 & -1 \end{pmatrix}$$

$$BA = \begin{pmatrix} 0 \cdot 1 + 1 \cdot 3 & 0 \cdot 2 + 1 \cdot 4 \\ 5 \cdot 1 + (-1) \cdot 3 & 5 \cdot 2 + (-1) \cdot 4 \end{pmatrix} = \begin{pmatrix} 3 & 4 \\ 2 & 6 \end{pmatrix}$$

Hai kết quả khác nhau: **phép nhân ma trận không giao hoán**.

## Tính chất của phép nhân

- Kết hợp: $(AB)C = A(BC)$.
- Phân phối: $A(B + C) = AB + AC$ và $(A + B)C = AC + BC$.
- Ma trận đơn vị: $AI = IA = A$.
- Nói chung $AB \neq BA$.
- $AB = O$ **không** suy ra $A = O$ hoặc $B = O$:

$$\begin{pmatrix} 1 & 0 \\ 0 & 0 \end{pmatrix} \begin{pmatrix} 0 & 0 \\ 0 & 1 \end{pmatrix} = \begin{pmatrix} 0 & 0 \\ 0 & 0 \end{pmatrix}.$$

## Chuyển vị của tổng và tích

$$(A + B)^T = A^T + B^T, \qquad (kA)^T = kA^T, \qquad (AB)^T = B^T A^T.$$

Chú ý thứ tự **đảo ngược** trong $(AB)^T$.

## Lũy thừa của ma trận vuông

Với $A$ vuông: $A^0 = I$, $A^k = A \cdot A^{k-1}$.

**Ví dụ 2.** Với $A = \begin{pmatrix} 1 & 1 \\ 0 & 1 \end{pmatrix}$:

$$A^2 = \begin{pmatrix} 1 & 2 \\ 0 & 1 \end{pmatrix}, \quad A^3 = \begin{pmatrix} 1 & 3 \\ 0 & 1 \end{pmatrix}, \quad \ldots, \quad A^n = \begin{pmatrix} 1 & n \\ 0 & 1 \end{pmatrix}.$$

Có thể chứng minh công thức tổng quát bằng quy nạp: $A^{n+1} = A^n A$.

## Lỗi thường gặp

- Nhân hai ma trận không khớp cỡ, hoặc nhầm cỡ của kết quả. Hãy viết cỡ ra trước: $(m \times n)(n \times p) = m \times p$.
- Dùng hằng đẳng thức như với số: $(A + B)^2 = A^2 + AB + BA + B^2$, **không** bằng $A^2 + 2AB + B^2$ trừ khi $AB = BA$.
- Viết $(AB)^T = A^T B^T$; đúng phải là $B^T A^T$.

## Tóm tắt

- Cộng và nhân với số thực hiện theo từng phần tử, cần cùng cỡ.
- $c_{ij}$ = hàng $i$ của $A$ nhân cột $j$ của $B$; cần số cột của $A$ bằng số hàng của $B$.
- Phép nhân kết hợp, phân phối nhưng không giao hoán.

## Câu hỏi kiểm tra

Câu 1: $A$ có cỡ $2 \times 3$, $B$ có cỡ $3 \times 4$. Tích $AB$ có cỡ nào?
A. $3 \times 3$
B. $2 \times 4$
C. $4 \times 2$
D. Không nhân được
Đáp án: B
Giải thích: $(2 \times 3)(3 \times 4)$: số cột của $A$ bằng số hàng của $B$ nên kết quả có cỡ $2 \times 4$.

Câu 2: Tích $\begin{pmatrix} 1 & 2 \\ 0 & 1 \end{pmatrix} \begin{pmatrix} 3 \\ 4 \end{pmatrix}$ bằng vectơ cột nào?
A. $(3, 8)^T$
B. $(7, 4)^T$
C. $(11, 8)^T$
D. $(11, 4)^T$
Đáp án: D
Giải thích: Hàng 1: $1 \cdot 3 + 2 \cdot 4 = 11$. Hàng 2: $0 \cdot 3 + 1 \cdot 4 = 4$.

Câu 3: $(AB)^T$ bằng biểu thức nào?
A. $B^T A^T$
B. $A^T B^T$
C. $BA$
D. $AB$
Đáp án: A
Giải thích: Chuyển vị của tích đảo thứ tự các thừa số: $(AB)^T = B^T A^T$.

Câu 4: Với $A = \begin{pmatrix} 1 & 1 \\ 0 & 1 \end{pmatrix}$, ma trận $A^3$ là gì?
A. $\begin{pmatrix} 1 & 1 \\ 0 & 1 \end{pmatrix}$
B. $\begin{pmatrix} 3 & 3 \\ 0 & 3 \end{pmatrix}$
C. $\begin{pmatrix} 1 & 3 \\ 0 & 1 \end{pmatrix}$
D. $\begin{pmatrix} 1 & 1 \\ 0 & 3 \end{pmatrix}$
Đáp án: C
Giải thích: Theo công thức $A^n = \begin{pmatrix} 1 & n \\ 0 & 1 \end{pmatrix}$, với $n = 3$ được phần tử góc trên phải bằng $3$.
